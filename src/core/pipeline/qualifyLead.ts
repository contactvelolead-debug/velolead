/**
 * pg-boss job handler for "qualify-lead".
 *
 * Triggered when an inbound reply arrives (wired in the reply-webhook step).
 * Reads the full conversation, classifies via Claude, writes Lead.score + Event.
 *
 * Never throws for permanent failures (lead not found, too few messages) —
 * those return cleanly so pg-boss does NOT retry pointlessly.
 * Transient LLM failures are handled inside classifyLead (defaults to "warm").
 */
import { db } from "@/db/prisma";
import type { LeadScore, OrgLanguage } from "@prisma/client";
import { classifyLead } from "@/ai/classifier";
import { generateConversationReply } from "@/ai/prompts/conversationReply";
import { loadBusinessKnowledge } from "@/core/org/loadBusinessKnowledge";
import type { BusinessKnowledge } from "@/core/org/businessProfile";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import { isOptedOut } from "@/core/leads/optOut";
import { isAiPaused, customerWaitingSince } from "@/core/leads/humanTakeover";
import { scheduleHandBackCheck } from "@/core/pipeline/handBack";
import { resolveNudgeConfig } from "@/core/org/nudgeConfig";
import type { WhatsAppSendCreds } from "@/messaging/whatsapp/waCreds";
import { alertSalesperson } from "@/core/pipeline/alertSalesperson";
import { proposeAppointment } from "@/core/pipeline/proposeAppointment";
import { confirmAppointment } from "@/core/pipeline/confirmAppointment";
import { sendWAText } from "@/messaging/whatsapp/sendWaText";
import { getLeadUsage } from "@/core/billing/usage";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES } from "@/queue/jobs";
import { logger } from "@/lib/logger";

const CLASS_TO_SCORE: Record<"hot" | "warm" | "cold", LeadScore> = {
  hot:  "HOT",
  warm: "WARM",
  cold: "COLD",
};

// WhatsApp only allows free-form replies within 24h of the lead's last inbound message.
const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function qualifyLead({ leadId }: { leadId: string }): Promise<void> {
  const lead = await db.lead.findUnique({
    where: { id: leadId },
    include: {
      org: true,
      conversation: {
        include: { messages: { orderBy: { sentAt: "asc" } } },
      },
    },
  });

  if (!lead) {
    logger.error({ leadId }, "qualifyLead: lead not found — dropping job");
    return;
  }

  const messages = lead.conversation?.messages ?? [];

  // We can only classify once the LEAD has actually said something.
  //
  // This used to require >= 2 messages (our question + their reply), which silently
  // skipped every lead-initiated conversation: a Click-to-WhatsApp lead has exactly
  // ONE message — theirs — and would never have been classified or alerted on.
  // Requiring an inbound message is both correct and strictly more permissive:
  // a form lead still needs their reply, and an outbound-only lead is still skipped.
  if (!messages.some((m) => m.direction === "INBOUND")) {
    logger.info({ leadId, messageCount: messages.length }, "qualifyLead: no inbound message yet — skipping");
    return;
  }

  // ── A person has taken over this conversation ─────────────────────────────
  // The owner replied by hand (phone app, dashboard or relay). Their message is
  // already saved by saveReply, so it shows in the dashboard; the AI must not
  // classify, answer or offer slots on top of a human — and spends nothing.
  // Cleared by "Let AI continue" on the lead page. See humanTakeover.ts.
  if (isAiPaused(lead)) {
    logger.info({ leadId, via: lead.aiPausedReason }, "qualifyLead: human has taken over — AI paused, skipping");
    // The customer just wrote to a lead a person is handling. Start the safety
    // net: if the owner doesn't answer within handBackMinutes, the AI takes the
    // conversation back (handBack.ts). Best-effort — never fails this job.
    const waitingSince = customerWaitingSince(messages);
    if (waitingSince) {
      await scheduleHandBackCheck(leadId, waitingSince, resolveNudgeConfig(lead.org.config).handBackMinutes)
        .catch((err) => logger.error({ leadId, err: String(err) }, "qualifyLead: could not schedule hand-back check"));
    }
    return;
  }

  // ── Billing reply-path spend gate ─────────────────────────────────────────
  // Mirrors handleNewLead's gate exactly: an org with no active subscription, or
  // one over its plan's fair-use cap, spends ZERO on the reply path — no Claude
  // classification, no AI WhatsApp reply. The lead stays persisted (it already is);
  // we just skip the billable work. Resumes automatically when billing recovers.
  const usage = await getLeadUsage(lead.orgId);
  if (usage.billingBlocked) {
    const already = await db.event.findFirst({
      where:  { leadId, type: "OUTREACH_PAUSED_BILLING" },
      select: { id: true },
    });
    if (!already) {
      await db.event.create({
        data: {
          orgId: lead.orgId,
          leadId,
          type:  "OUTREACH_PAUSED_BILLING",
          meta:  { status: usage.status, stage: "qualify" },
        },
      });
    }
    logger.warn(
      { leadId, orgId: lead.orgId, status: usage.status },
      "qualifyLead: outreach paused — no active subscription (lead kept, zero spend)",
    );
    return;
  }
  if (usage.overLimit) {
    const already = await db.event.findFirst({
      where:  { leadId, type: "FAIR_USE_CAP_REACHED" },
      select: { id: true },
    });
    if (!already) {
      await db.event.create({
        data: {
          orgId: lead.orgId,
          leadId,
          type:  "FAIR_USE_CAP_REACHED",
          meta:  { used: usage.used, cap: usage.cap, stage: "qualify" },
        },
      });
    }
    logger.warn(
      { leadId, orgId: lead.orgId, used: usage.used, cap: usage.cap },
      "qualifyLead: over plan fair-use cap — reply paused (lead kept, zero spend)",
    );
    return;
  }

  // Per-org WhatsApp creds (the org's OWN number; env fallback in dev only).
  // Resolved up front now that the booking flows below also need them.
  const waCreds = await getOrgWhatsAppCreds(lead.orgId);

  const lastInbound = [...messages].reverse().find((m) => m.direction === "INBOUND");

  // ── Flow B: is this reply a pick from a slot offer we just sent? ───────────
  // Checked BEFORE classification: when a lead is answering "which time suits
  // you", that answer IS the meaning of the message, and re-classifying "2"
  // would be both wasteful and meaningless. A non-pick returns false and falls
  // straight through to normal qualification — never a dead end.
  if (lastInbound?.channel === "whatsapp") {
    let locked = false;
    try {
      locked = await confirmAppointment({ lead, text: lastInbound.body, waCreds });
    } catch (err) {
      // Booking is an enhancement on top of the reply path. If it breaks, the
      // lead must still be qualified exactly as they would have been before.
      logger.error({ leadId, err: String(err) }, "qualifyLead: confirmAppointment threw — continuing with normal qualification");
    }
    if (locked) {
      // A lead who books a time is HOT by definition — no Claude call needed to
      // establish that, and the owner has already been told.
      // Scoped by orgId as well as id — the same guarantee the offerings actions
      // make. The leadId here comes from our own enqueue, so this is not a live
      // hole; it makes the safety LOCAL instead of resting on every caller in the
      // chain staying correct. A mismatch matches zero rows rather than writing.
      await db.lead.updateMany({
        where: { id: leadId, orgId: lead.orgId },
        data:  { score: "HOT", qualifiedAt: lead.qualifiedAt ?? new Date() },
      });
      await markFirstResponseIfUnset(leadId, new Date());
      return;
    }
  }

  // Org-scoped business knowledge (catalog/FAQs/policies) grounds both the
  // classifier and the conversational reply. Never another org's offerings.
  const knowledge = await loadBusinessKnowledge(lead.org);
  const result    = await classifyLead(leadId, messages, lead.org.language, knowledge);
  const score     = CLASS_TO_SCORE[result.class];

  await db.lead.updateMany({
    where: { id: leadId, orgId: lead.orgId },
    data: {
      score,
      qualifiedAt: result.class !== "cold" ? new Date() : undefined,
    },
  });

  await db.event.create({
    data: {
      orgId:  lead.orgId,
      leadId,
      type:   "CLASSIFIED",
      meta:   { class: result.class, score, reason: result.reason },
    },
  });

  logger.info({ leadId, class: result.class, score, reason: result.reason }, "Lead classified");

  // ── Alert the owner ONLY for HOT leads ────────────────────────────────────
  // Matches the "push only the hottest" promise. The owner sees every lead in
  // the dashboard; only hot, engaged leads interrupt them on WhatsApp.
  // alertSalesperson has its own ALERTED-event idempotency guard.
  let offeredSlots = false;
  if (result.class === "hot") {
    // NON-NEGOTIABLE: the owner's alert channel being broken must NEVER stop us
    // replying to the lead. A Resend rejection or a WhatsApp blip used to throw
    // here, failing the whole qualify-lead job — so the CUSTOMER got silence and
    // every retry re-ran classification. The alert is retried on its own lane
    // instead (idempotent via the ALERTED event); the conversation continues.
    try {
      await alertSalesperson({ leadId });
    } catch (err) {
      logger.error({ leadId, err: String(err) }, "qualifyLead: owner alert failed — retrying on alert-owner, lead reply continues");
      await db.event.create({
        data: { orgId: lead.orgId, leadId, type: "FAILED", meta: { step: "owner_alert", error: String(err) } },
      });
      try {
        await bossReady;
        await boss.send(JOB_NAMES.ALERT_OWNER, { leadId }, { startAfter: 30 });
      } catch (enqueueErr) {
        logger.error({ leadId, err: String(enqueueErr) }, "qualifyLead: could not enqueue alert-owner retry");
      }
    }

    // ── Flow A: lock the time at the yes-moment ─────────────────────────────
    // HOT already means "ready to proceed, asking for a demo/visit/quote", so it
    // IS the ready-to-book signal — no extra classifier axis and no second Claude
    // call. No-ops entirely when the org has booking off (the default).
    try {
      offeredSlots = await proposeAppointment({
        lead,
        lastInboundAt: lastInbound?.sentAt ?? null,
        waCreds,
      });
    } catch (err) {
      logger.error({ leadId, err: String(err) }, "qualifyLead: proposeAppointment threw — HOT path unaffected");
    }
    if (offeredSlots) await markFirstResponseIfUnset(leadId, new Date());
  }

  // ── Send the AI's next Hinglish reply back to the lead (WhatsApp only) ─────
  // The classify + alert above run regardless. This conversational reply is
  // best-effort: any failure here is logged and swallowed so it can NEVER break
  // classification or the owner alert.
  //
  // Skipped when we just offered slots: the offer already answers them, and two
  // outbound messages back-to-back reads as spam and muddles "reply with a number".
  if (!offeredSlots) {
    await maybeSendConversationReply(lead, messages, knowledge, waCreds);
  }
}

/**
 * Stamp firstResponseAt the first time WE reply to a lead-initiated conversation.
 *
 * For form leads it is set by handleNewLead when the template goes out. A
 * Click-to-WhatsApp lead never gets a template, so without this their speed-to-lead
 * metric would stay empty forever. Conditional update (firstResponseAt: null) keeps
 * it idempotent and never overwrites a real earlier timestamp.
 */
async function markFirstResponseIfUnset(leadId: string, at: Date): Promise<void> {
  const updated = await db.lead.updateMany({
    where: { id: leadId, firstResponseAt: null },
    data:  { firstResponseAt: at },
  });
  if (updated.count > 0) {
    logger.info({ leadId }, "qualifyLead: first response recorded (lead-initiated conversation)");
  }
}

/**
 * Generate and send the AI's next conversational reply to the lead.
 *
 * Guards (all required to send):
 *   • The lead's most recent inbound message arrived via WhatsApp.
 *   • The lead has a phone number.
 *   • We are still inside WhatsApp's 24h free-form window.
 *
 * On a closed window, missing phone, non-WhatsApp reply, or LLM/send failure we
 * simply log and return — never throw, never send a template.
 */
async function maybeSendConversationReply(
  lead:      { id: string; orgId: string; phone: string | null; org: { language: OrgLanguage } },
  messages:  { direction: string; body: string; channel: string; sentAt: Date }[],
  knowledge: BusinessKnowledge,
  waCreds:   WhatsAppSendCreds | null,
): Promise<void> {
  // Only continue a WhatsApp conversation (this loop is WhatsApp-only).
  const lastInbound = [...messages].reverse().find((m) => m.direction === "INBOUND");
  if (!lastInbound || lastInbound.channel !== "whatsapp") {
    return; // reply came on a non-WhatsApp channel — out of scope
  }
  if (!lead.phone) {
    logger.info({ leadId: lead.id }, "aiReply: lead has no phone — skipping");
    return;
  }
  if (await isOptedOut(lead.orgId, lead.phone)) {
    logger.info({ leadId: lead.id }, "aiReply: lead opted out — not sending");
    return;
  }

  // 24h window guard — outside it, free-form text is not allowed by WhatsApp.
  const ageMs = Date.now() - lastInbound.sentAt.getTime();
  if (ageMs > WHATSAPP_WINDOW_MS) {
    logger.info({ leadId: lead.id, ageMs }, "aiReply: 24h WhatsApp window closed — not sending");
    return;
  }

  // Generate the reply. LLM failure (after llmClient's own retry) → log & skip.
  let replyText: string;
  try {
    replyText = await generateConversationReply(messages, lead.org.language, knowledge);
  } catch (err) {
    logger.warn({ leadId: lead.id, err: String(err) }, "aiReply: LLM failed — skipping reply (owner alert unaffected)");
    return;
  }
  if (!replyText) {
    logger.warn({ leadId: lead.id }, "aiReply: empty reply — skipping");
    return;
  }

  // Send free-form via the shared WhatsApp sender (returns undefined on failure).
  const waPhone = lead.phone.replace(/^\+/, "").replace(/[\s\-]/g, "");
  const waId = await sendWAText(waPhone, replyText, waCreds);
  if (!waId) {
    logger.warn({ leadId: lead.id }, "aiReply: WhatsApp send failed — not saved");
    return;
  }

  // Persist as an OUTBOUND message so it shows in the dashboard conversation.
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
      channel:        "whatsapp",
      body:           replyText,
      metadata:       { channelMessageId: waId, source: "ai_reply" },
    },
  });

  // For a lead-initiated (Click-to-WhatsApp) conversation this IS our first
  // response — no template was ever sent — so the SLA clock starts here.
  await markFirstResponseIfUnset(lead.id, new Date());

  logger.info({ leadId: lead.id, waId }, "aiReply: AI Hinglish reply sent to lead");
}
