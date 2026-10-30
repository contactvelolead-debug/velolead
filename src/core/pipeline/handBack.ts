/**
 * The owner's side of a human takeover — so they never have to keep opening the
 * website to find out what the AI is doing.
 *
 *   sendTakeoverNotice  — right after a takeover from the phone app, tell the
 *                         owner on WhatsApp the AI paused and how to hand back
 *                         ("ai on").
 *   scheduleHandBackCheck / handBackCheck
 *                       — the safety net. When the customer writes to a paused
 *                         lead and the owner does not answer within the org's
 *                         handBackMinutes, the AI takes the conversation back,
 *                         answers, and tells the owner. An owner who is actively
 *                         replying is never interrupted: their reply ends the
 *                         customer's wait, so the check finds nothing to do.
 *   enqueueReplyIfWaiting
 *                       — after ANY resume, if the customer is already waiting,
 *                         let the AI answer now instead of at their next message.
 *
 * Owner messages go only to the owner's own number (resolveOwnerAlertPhone —
 * never the business number itself). They are free-form text, which WhatsApp
 * delivers only inside the owner's 24-hour window; when it is closed they are
 * skipped, and the dashboard badge, the daily summary and the safety net still
 * cover the owner.
 */
import { db } from "@/db/prisma";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES } from "@/queue/jobs";
import { sendWAText } from "@/messaging/whatsapp/sendWaText";
import { emailChannel } from "@/messaging/email/resendChannel";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import { resolveOwnerAlertPhone } from "@/core/org/ownerNotify";
import { ownerWhatsappEnvDefault } from "@/core/org/ownerEnvFallback";
import { resolveOwnerEmailRecipient } from "@/core/org/ownerAlertEmail";
import { resolveNudgeConfig } from "@/core/org/nudgeConfig";
import { cleanLeadName } from "@/core/leads/leadName";
import { buildTakeoverNotice } from "@/core/leads/takeoverMessages";
import {
  isAiPaused,
  resumeAi,
  customerWaitingSince,
  recordTakeoverNotice,
} from "@/core/leads/humanTakeover";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

const appUrl = () => env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");

/** Tell the owner the AI paused. Best-effort — never throws for a closed window. */
export async function sendTakeoverNotice({ leadId }: { leadId: string }): Promise<void> {
  const lead = await db.lead.findUnique({
    where:  { id: leadId },
    select: { id: true, orgId: true, name: true, aiPausedAt: true, org: { select: { config: true } } },
  });
  if (!lead || !isAiPaused(lead)) return; // resumed already — nothing to tell

  const waCreds    = await getOrgWhatsAppCreds(lead.orgId);
  const ownerPhone = resolveOwnerAlertPhone(lead.org.config, ownerWhatsappEnvDefault(), waCreds);
  if (!ownerPhone) {
    logger.info({ leadId }, "takeoverNotice: no separate owner number — badge + daily summary cover it");
    return;
  }

  const { handBackMinutes } = resolveNudgeConfig(lead.org.config);
  const waId = await sendWAText(ownerPhone, buildTakeoverNotice(lead.name, handBackMinutes), waCreds);
  if (!waId) {
    logger.info({ leadId }, "takeoverNotice: not delivered (owner's 24h window closed) — badge + daily summary cover it");
    return;
  }
  await recordTakeoverNotice(lead.orgId, lead.id, waId);
}

/**
 * Called by qualifyLead when a customer writes to a PAUSED lead. Schedules one
 * check for when this wait would hit the org's limit. Each check is idempotent
 * and re-reads everything, so extra checks from a burst of messages are harmless.
 */
export async function scheduleHandBackCheck(
  leadId:          string,
  waitingSince:    Date,
  handBackMinutes: number,
): Promise<void> {
  if (handBackMinutes <= 0) return; // the owner chose "never hand back"
  const due = new Date(waitingSince.getTime() + handBackMinutes * 60_000);
  await bossReady;
  await boss.send(
    JOB_NAMES.HAND_BACK_CHECK,
    { leadId },
    { startAfter: due > new Date() ? due : new Date(), retryLimit: 3, retryDelay: 30, retryBackoff: true },
  );
}

/** If the customer is waiting, run qualification now so the AI answers them. */
export async function enqueueReplyIfWaiting(orgId: string, leadId: string): Promise<boolean> {
  const messages = await db.message.findMany({
    where:   { orgId, conversation: { leadId } },
    orderBy: { sentAt: "asc" },
    select:  { direction: true, sentAt: true },
  });
  if (!customerWaitingSince(messages)) return false;
  await bossReady;
  await boss.send(JOB_NAMES.QUALIFY_LEAD, { leadId }, {
    retryLimit: 3, retryDelay: 15, retryBackoff: true,
    singletonKey: leadId, singletonSeconds: 15, singletonNextSlot: true, // same burst rule as saveReply
  });
  return true;
}

/** The safety net. */
export async function handBackCheck({ leadId }: { leadId: string }): Promise<void> {
  const lead = await db.lead.findUnique({
    where:  { id: leadId },
    select: {
      id: true, orgId: true, name: true, aiPausedAt: true,
      org: { select: { config: true } },
      conversation: { select: { messages: { orderBy: { sentAt: "asc" }, select: { direction: true, sentAt: true } } } },
    },
  });
  if (!lead || !isAiPaused(lead)) return; // already handed back

  const { handBackMinutes } = resolveNudgeConfig(lead.org.config);
  if (handBackMinutes <= 0) return;

  const since = customerWaitingSince(lead.conversation?.messages ?? []);
  if (!since) return; // the owner answered — nobody is waiting

  const waitedMs = Date.now() - since.getTime();
  // Not due yet: a later customer message moved the wait start; the check that
  // message scheduled will handle it.
  if (waitedMs < handBackMinutes * 60_000) return;

  const waitedMinutes = Math.round(waitedMs / 60_000);
  const resumed = await resumeAi({ orgId: lead.orgId, leadId, by: "auto_hand_back", waitedMinutes });
  if (!resumed) return; // someone resumed it in the meantime

  await enqueueReplyIfWaiting(lead.orgId, leadId);
  await notifyOwnerOfHandBack(lead, waitedMinutes).catch((err) =>
    logger.warn({ leadId, err: String(err) }, "handBack: owner notice failed — the AI has still taken over"),
  );
  logger.info({ leadId, waitedMinutes }, "handBack: customer waited unanswered — AI took the conversation back");
}

/** "Rahul waited 30 min — the AI has taken over again." WhatsApp, else email. */
async function notifyOwnerOfHandBack(
  lead: { id: string; orgId: string; name: string | null; org: { config: unknown } },
  waitedMinutes: number,
): Promise<void> {
  const who = cleanLeadName(lead.name) ?? "A lead";

  const waCreds    = await getOrgWhatsAppCreds(lead.orgId);
  const ownerPhone = resolveOwnerAlertPhone(lead.org.config, ownerWhatsappEnvDefault(), waCreds);
  if (ownerPhone) {
    const text =
      `🤖 ${who} waited ${waitedMinutes} min with no reply, so the AI has taken the conversation back and is answering them.\n` +
      `To handle them yourself again, just reply to ${who} — the AI will step back.`;
    if (await sendWAText(ownerPhone, text, waCreds)) return;
  }

  const recipient = await resolveOwnerEmailRecipient(lead.orgId);
  if (!recipient) return;
  await emailChannel.send({
    to:      { email: recipient.email, name: recipient.name },
    subject: `${recipient.subjectPrefix}${who} waited ${waitedMinutes} min — the AI took over again`,
    body: [
      `${who} wrote to you and waited ${waitedMinutes} minutes without a reply, so the AI has taken the conversation back and is answering them.`,
      "",
      "To handle them yourself again, just reply to them — the AI will step back.",
      "",
      `Open the lead: ${appUrl()}${recipient.leadsPath}/${lead.id}`,
      "",
      "— Velolead",
    ].join("\n"),
    leadId: lead.id,
  });
}
