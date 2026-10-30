/**
 * pg-boss job handler: sends one step in a lead's follow-up reminder sequence.
 *
 * ── Idempotency: at-most-once delivery ────────────────────────────────────────
 * sentAt is set BEFORE the message is sent.
 * If the job retries after a failure, sentAt is already set → immediate no-op.
 * This means a failed send "uses up" the step — the lead may miss that reminder.
 * This is intentional: double-sending is worse than a missed reminder.
 *
 * ── Cancellation ──────────────────────────────────────────────────────────────
 * saveReply() sets cancelledAt on all pending steps when a lead replies.
 * The pg-boss job still fires but the updateMany guard sees count=0 → no-op.
 *
 * ── Message templates ─────────────────────────────────────────────────────────
 * EDITABLE — adjust tone per step. Org can override via config.followUp.steps[i].message.
 */
import { db } from "@/db/prisma";
import { reportError } from "@/lib/reportError";
import { resolveChannel } from "@/messaging";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import { cleanLeadName } from "@/core/leads/leadName";
import { isOptedOut } from "@/core/leads/optOut";
import { isAiPaused } from "@/core/leads/humanTakeover";
import { pickTemplate } from "@/messaging/whatsapp/waCreds";
import { getDefaultTemplate, renderTemplate } from "@/messaging/whatsapp/defaultTemplates";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

// ── EDITABLE: default Hinglish reminder templates per step (0-indexed) ─────────
// Vertical-neutral (works for any business). Override per-org/per-step via
// Organization.config.followUp.steps[i].message. The last one repeats for extra steps.
const REMINDER_TEMPLATES: ((name: string | null) => string)[] = [
  // Step 0 — 15 minutes: gentle, casual. Rendered from the SHARED default copy so the
  // stored Message body matches the approved `followUp` template actually delivered.
  (n) => renderTemplate(getDefaultTemplate("followUp").content, [n ?? "there"]),

  // Step 1 — 1 hour: slightly more specific
  (n) => `Namaskar${n ? " " + n + " ji" : ""}! Aapki enquiry ke baare mein koi sawaal? Hum available hain — bas reply karein.`,

  // Step 2 — 1 day: final nudge, creates mild urgency
  (n) => `Hi ${n ?? "there"}, ye hamara last follow-up hai — agar abhi bhi interest hai toh aaj bata dijiye. Hum aapki help karne ke liye yahan hain! 🙌`,
];

function buildReminderBody(stepIndex: number, leadName: string | null, customMsg?: string): string {
  if (customMsg) return customMsg;
  const fn = REMINDER_TEMPLATES[Math.min(stepIndex, REMINDER_TEMPLATES.length - 1)];
  // Junk profile names ("....", "N/A") must not reach the customer.
  return fn(cleanLeadName(leadName));
}

export async function sendFollowUp({ followUpStepId }: { followUpStepId: string }): Promise<void> {
  // ── 1. Atomic claim ────────────────────────────────────────────────────────
  // updateMany returns count=0 if the row was already claimed or cancelled.
  // This is the sole idempotency guard — no other code should send follow-ups.
  const claimed = await db.followUpStep.updateMany({
    where: { id: followUpStepId, sentAt: null, cancelledAt: null },
    data:  { sentAt: new Date() },
  });

  if (claimed.count === 0) {
    logger.info({ followUpStepId }, "sendFollowUp: already sent or cancelled — no-op");
    return;
  }

  // ── 2. Fetch full record ───────────────────────────────────────────────────
  const followUp = await db.followUpStep.findUnique({
    where:   { id: followUpStepId },
    include: { lead: { include: { org: true } } },
  });

  if (!followUp?.lead) {
    // The step was just claimed, so this consumes it. Nothing can be written to
    // the lead — we do not have one — so this has to be loud enough to notice.
    reportError(new Error("sendFollowUp: step or lead missing after claim"), {
      job: "send-follow-up",
      followUpStepId,
      alert: "follow-up-consumed-without-lead",
      impact: "This follow-up is marked sent and will never be delivered or retried.",
    });
    return;
  }

  const { lead, step: stepIndex } = followUp;

  // ── 3. Late-cancellation guard ────────────────────────────────────────────
  // saveReply() should have set cancelledAt, but handle races here too.
  // If the lead has progressed past CONTACTED they have replied.
  // Likewise when a person has taken the conversation over (markHumanTakeover
  // cancels pending steps, but a step claimed in the same instant lands here).
  if (!["NEW", "CONTACTED"].includes(lead.status) || isAiPaused(lead)) {
    await db.followUpStep.update({
      where: { id: followUpStepId },
      data:  { sentAt: null, cancelledAt: new Date() },
    });
    logger.info(
      { followUpStepId, leadId: lead.id, status: lead.status },
      "sendFollowUp: lead progressed — late cancel"
    );
    return;
  }

  // Opt-out gate: never send a follow-up to a lead who asked to stop.
  if (await isOptedOut(lead.orgId, lead.phone)) {
    logger.info({ followUpStepId, leadId: lead.id }, "sendFollowUp: lead opted out — skipping");
    return;
  }

  // ── 4. Build message ──────────────────────────────────────────────────────
  const orgCfg    = (lead.org.config ?? {}) as Record<string, unknown>;
  const followCfg = orgCfg.followUp as { steps?: { message?: string }[] } | undefined;
  const customMsg = followCfg?.steps?.[stepIndex]?.message;
  const body      = buildReminderBody(stepIndex, lead.name, customMsg);

  // ── 5. Resolve channel and send ───────────────────────────────────────────
  // Per-org WhatsApp creds (the org's OWN number/token) drive channel choice + send.
  const waCreds = await getOrgWhatsAppCreds(lead.orgId);

  let channel;
  try {
    channel = resolveChannel(lead, waCreds);
  } catch (err) {
    logger.error({ followUpStepId, leadId: lead.id, err: String(err) }, "sendFollowUp: no channel");
    await db.event.create({
      data: {
        orgId: lead.orgId, leadId: lead.id, type: "FAILED",
        meta: { step: "follow_up_send", followUpStep: stepIndex, reason: "no_contactable_channel" },
      },
    }).catch(() => undefined);
    return; // permanent failure — don't retry, but do not hide it either
  }

  // sentAt is already set — that is the idempotency guard, and it is the right
  // trade: a follow-up delivered twice is spam, and spam on WhatsApp costs the
  // number its quality rating. But it means a send that fails HERE leaves a step
  // that looks sent for ever, with the lead never having heard from us and
  // nothing anywhere saying so. Record the failure on the lead; do not clear
  // sentAt, or a retry could deliver a message that in fact went out.
  let channelMessageId: string | undefined;
  let actualBody: string | undefined;
  try {
    ({ channelMessageId, actualBody } = await channel.send({
      to:     lead,
      body,
      leadId: lead.id,
      waCreds,
      // WhatsApp follow-ups need an approved template (no open 24h session for a
      // lead who hasn't replied). Prefer the org's own follow-up template, then env,
      // otherwise the channel falls back to the lead template.
      templateName: pickTemplate(waCreds, "followUp") || env.WHATSAPP_FOLLOWUP_TEMPLATE_NAME || undefined,
    }));
  } catch (err) {
    logger.error({ followUpStepId, leadId: lead.id, step: stepIndex, err: String(err) }, "sendFollowUp: send failed after the step was claimed");
    await db.event.create({
      data: {
        orgId: lead.orgId, leadId: lead.id, type: "FAILED",
        meta: { step: "follow_up_send", followUpStep: stepIndex, error: String(err) },
      },
    }).catch(() => undefined);
    return; // claimed and lost, but now visibly so
  }

  // ── 6. Record outbound message ────────────────────────────────────────────
  const convo = await db.conversation.upsert({
    where:  { leadId: lead.id },
    update: {},
    create: { orgId: lead.orgId, leadId: lead.id },
  });

  await db.message.create({
    data: {
      orgId:          lead.orgId,
      conversationId: convo.id,
      direction:      "OUTBOUND",
      channel:        channel.name,
      body:           actualBody ?? body,
      metadata:       { channelMessageId: channelMessageId ?? null, followUpStep: stepIndex },
    },
  });

  await db.event.create({
    data: {
      orgId:  lead.orgId,
      leadId: lead.id,
      type:   "FOLLOW_UP_SENT",
      meta:   { step: stepIndex, followUpStepId, channel: channel.name },
    },
  });

  logger.info(
    { leadId: lead.id, step: stepIndex, channel: channel.name },
    "Follow-up reminder sent"
  );
}
