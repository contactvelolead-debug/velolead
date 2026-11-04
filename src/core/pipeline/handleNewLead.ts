import { db } from "@/db/prisma";
import { resolveChannel } from "@/messaging";
import { templatesPending } from "@/messaging/whatsapp/waCreds";
import { checkReachability } from "@/core/leads/checkReachability";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import { isOptedOut } from "@/core/leads/optOut";
import { scheduleFollowUps }  from "@/core/pipeline/scheduleFollowUps";
import { routeLead }           from "@/core/routing/routeLead";
import { getLeadUsage }        from "@/core/billing/usage";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES, type HandleNewLeadPayload } from "@/queue/jobs";
import { logger } from "@/lib/logger";
import { reportError } from "@/lib/reportError";

// First contact needs an APPROVED WhatsApp template. When a Gupshup org's
// auto-provisioned templates are still pending, we DON'T crash or burn the lead —
// we re-check on a delay until approval, then give up (visibly) after ~3h.
const TEMPLATE_WAIT_DELAY_MS      = 10 * 60 * 1000; // 10 min between re-checks
const MAX_TEMPLATE_WAIT_ATTEMPTS  = 18;             // ~3 hours, then stop re-queuing

/**
 * pg-boss job handler for "handle-new-lead".
 *
 * Two phases — both idempotent so retries are safe:
 *
 * Phase 1 (guarded by firstResponseAt):
 *   resolve channel → reachability check → generate AI message → send → commit
 *
 * Phase 2 (guarded by ALERTED event in alertSalesperson):
 *   email the org owner with name, phone, enquiry summary, reachability, classification
 *
 * If Phase 1 succeeds but Phase 2 fails, the job retries. firstResponseAt is
 * already set so Phase 1 is skipped; Phase 2 runs again.
 * The lead is NEVER dropped — it is always persisted before any fallible work.
 */
export async function handleNewLead({
  leadId,
  templateWaitAttempt,
  originatedInbound,
  screenedOut,
}: HandleNewLeadPayload): Promise<void> {
  // ── 1. Fetch the lead (include org for language) ──────────────────────────
  const lead = await db.lead.findUnique({
    where:   { id: leadId },
    include: { org: true },
  });

  if (!lead) {
    // A queued lead that no longer exists. No Event can be written — the row it
    // would point at is gone — so this has to escalate, or a lead that vanished
    // between enqueue and processing leaves nothing behind at all.
    reportError(new Error("handleNewLead: lead not found"), {
      job: "handle-new-lead", leadId,
      alert: "queued-lead-missing",
      impact: "A lead was queued for first contact and no longer exists. It will never be messaged.",
    });
    return;
  }

  // ── Screened as not-a-customer ─────────────────────────────────────────────
  // The inbound screener judged this sender not to be a customer of this
  // business (a relative, a vendor, a wrong number). The lead is KEPT — visible,
  // searchable and one click from being converted — but nothing is sent. Auto-
  // replying to non-customers drives blocks and spam reports, and a sustained
  // block rate degrades the WhatsApp number's quality rating, which is the
  // customer's real business line.
  //
  // Recorded as a FAILED event so the dashboard explains itself via the existing
  // contact-issue badge, rather than the lead looking mysteriously ignored.
  if (screenedOut) {
    const already = await db.event.findFirst({
      // orgId included even though leadId is a cuid: "every query scoped to the
      // caller's org" is the rule this codebase is built on, and a lookup that
      // silently works without it is how that rule erodes.
      where:  { orgId: lead.orgId, leadId, type: "FAILED", meta: { path: ["reason"], equals: "not_an_enquiry" } },
      select: { id: true },
    });
    if (!already) {
      await db.event.create({
        data: {
          orgId:  lead.orgId,
          leadId,
          type:   "FAILED",
          meta:   { reason: "not_an_enquiry" },
        },
      });
    }
    logger.info(
      { leadId, orgId: lead.orgId },
      "handleNewLead: screened as not a sales enquiry — no auto-response sent",
    );
    return;
  }

  // Track when the initial response was sent — used as base for follow-up delays.
  // Set to the existing DB timestamp on retries so scheduling stays idempotent.
  let respondedAt: Date | null = lead.firstResponseAt;

  // ── 2. Route to a rep (idempotent — skip if already assigned) ────────────
  if (!lead.assignedToId) {
    const routed = await routeLead({ id: leadId, orgId: lead.orgId, rawPayload: lead.rawPayload });
    if (routed) {
      const now = new Date();
      await db.lead.update({
        where: { id: leadId },
        data:  { assignedToId: routed.userId, assignedAt: now },
      });
      await db.event.create({
        data: {
          orgId:  lead.orgId,
          leadId,
          type:   "LEAD_ASSIGNED",
          meta:   { userId: routed.userId, strategy: routed.strategy },
        },
      });
      // Update the in-memory lead so Phase 1 and alertSalesperson see the assignment
      lead.assignedToId = routed.userId;
      logger.info({ leadId, userId: routed.userId, strategy: routed.strategy }, "Lead routed to rep");
    }
  }

  // ── Soft-enforce the monthly lead cap ─────────────────────────────────────
  // Over the plan's cap, we STILL keep the lead (it's already stored) but PAUSE
  // the automated outreach + follow-ups. A lead is NEVER dropped (CLAUDE.md #1).
  // Only first run matters; if Phase 1 already ran, the lead was within cap then.
  if (!respondedAt) {
    const usage = await getLeadUsage(lead.orgId);

    // ── Billing gate: no active subscription → pause ALL outreach ────────────
    // Lead stays persisted (never dropped) but we spend ZERO — no Claude call,
    // no WhatsApp/SMS send — for a cancelled/expired/halted/unpaid org. Resumes
    // automatically when the subscription returns to ACTIVE (no backfill needed).
    if (usage.billingBlocked) {
      const already = await db.event.findFirst({
        where:  { leadId, type: "OUTREACH_PAUSED_BILLING" },
        select: { id: true },
      });
      if (!already) {
        await db.event.create({
          data: {
            orgId:  lead.orgId,
            leadId,
            type:   "OUTREACH_PAUSED_BILLING",
            meta:   { status: usage.status },
          },
        });
      }
      logger.warn(
        { leadId, orgId: lead.orgId, status: usage.status },
        "Outreach paused — no active subscription (lead kept, zero spend)",
      );
      return;
    }

    if (usage.overLimit) {
      // Over the plan's FAIR-USE cap. Same soft-pause mechanism as the billing
      // gate: keep the lead, spend ZERO (no Claude, no WhatsApp/SMS), and log a
      // FAIR_USE_CAP_REACHED event (idempotent) so the org surfaces for an upsell /
      // overage follow-up. Never a silent hard-stop — the lead is already stored.
      const already = await db.event.findFirst({
        where:  { leadId, type: "FAIR_USE_CAP_REACHED" },
        select: { id: true },
      });
      if (!already) {
        await db.event.create({
          data: {
            orgId:  lead.orgId,
            leadId,
            type:   "FAIR_USE_CAP_REACHED",
            meta:   { used: usage.used, cap: usage.cap },
          },
        });
      }
      logger.warn(
        { leadId, orgId: lead.orgId, used: usage.used, cap: usage.cap },
        "Lead over plan fair-use cap — auto-response paused (lead kept, zero spend)",
      );
      // No owner alert: alerts fire only for HOT leads after classification
      // (qualifyLead). Over-cap leads stay visible in the dashboard + billing usage.
      return;
    }
  }

  // ── Phase 1: send auto-response (skip if already done) ────────────────────
  if (!respondedAt) {
    // ── No phone → no WhatsApp auto-response ─────────────────────────────────
    // We never email a lead from Velolead's shared address (confusing when the lead
    // belongs to another business). Keep the lead (visible) and flag it so the
    // dashboard tells the owner to email this lead from THEIR OWN business email.
    if (!lead.phone) {
      await db.event.create({
        data: {
          orgId:  lead.orgId,
          leadId,
          type:   "FAILED",
          meta:   { reason: "no_phone_manual_email", email: lead.email },
        },
      });
      logger.info(
        { leadId, email: lead.email },
        "handleNewLead: no phone — manual email follow-up needed (no auto-response)",
      );
      return;
    }

    // ── Opt-out gate: never message a lead who asked to stop ─────────────────
    // Record WHY. Without an Event the owner sees a lead with no auto-response
    // and no explanation, which reads as "the product is broken" rather than
    // "this person asked us to stop" — the same gap contactIssue.ts exists to
    // close for every other skip reason.
    if (await isOptedOut(lead.orgId, lead.phone)) {
      const already = await db.event.findFirst({
        where:  { leadId, type: "FAILED" },
        select: { id: true },
      });
      if (!already) {
        await db.event.create({
          data: { orgId: lead.orgId, leadId, type: "FAILED", meta: { reason: "lead_opted_out" } },
        });
      }
      logger.info({ leadId, orgId: lead.orgId }, "handleNewLead: lead opted out — skipping auto-response");
      return;
    }

    // ── Lead-initiated (Click-to-WhatsApp / wa.me / QR / walk-in) ─────────────
    // They messaged US, so their 24h WhatsApp session is already open. Sending a
    // first-contact TEMPLATE here would be wrong (a canned "thanks for your
    // enquiry" on top of a live conversation) and would burn a paid template.
    // Instead: record reachability and stop. saveReply already enqueued
    // qualify-lead, which classifies and answers free-form in the open session.
    //
    // Deliberately skipped for this path:
    //   • resolveChannel  — WhatsApp is proven to work; they just used it
    //   • templatesPending — no template is needed, so approval can't block them
    //   • scheduleFollowUps — the AI conversation is live; reminders are for silence
    if (originatedInbound) {
      const reachability = checkReachability(lead);
      await db.lead.update({
        where: { id: leadId },
        data:  { reachabilityStatus: reachability.status },
      });
      await db.event.create({
        data: {
          orgId:  lead.orgId,
          leadId,
          type:   "REACHABILITY_CHECKED",
          meta:   { status: reachability.status, reason: reachability.reason, originatedInbound: true },
        },
      });
      logger.info(
        { leadId, orgId: lead.orgId },
        "handleNewLead: lead-initiated WhatsApp — no template, AI replies in the open session",
      );
      return;
    }

    // ── 3. Resolve channel ────────────────────────────────────────────────────
    // Per-org WhatsApp creds (the org's OWN number/token) drive the send.
    const waCreds = await getOrgWhatsAppCreds(lead.orgId);

    let channel;
    try {
      channel = resolveChannel(lead, waCreds);
    } catch (err) {
      logger.error({ leadId, err: String(err) }, "handleNewLead: no contactable channel");
      await db.event.create({
        data: {
          orgId:  lead.orgId,
          leadId,
          type:   "FAILED",
          meta: { reason: "no_contactable_channel", email: lead.email, phone: lead.phone },
        },
      });
      return; // permanent failure — do NOT retry
    }

    // ── Templates-not-ready gate (Gupshup auto-provisioned) ───────────────────
    // If this org's WhatsApp templates are still awaiting approval, the first-contact
    // template send would be rejected. Don't crash the pipeline or drop the lead:
    // re-queue this job on a delay and try again, until approval flips it ready.
    if (templatesPending(waCreds)) {
      const attempt = (templateWaitAttempt ?? 0) + 1;
      if (attempt > MAX_TEMPLATE_WAIT_ATTEMPTS) {
        await db.event.create({
          data: { orgId: lead.orgId, leadId, type: "FAILED", meta: { reason: "templates_not_approved", attempts: attempt } },
        });
        logger.warn({ leadId, orgId: lead.orgId, attempt }, "handleNewLead: WhatsApp templates still not approved — giving up (lead kept, owner can retry)");
        return;
      }
      await bossReady;
      await boss.send(
        JOB_NAMES.HANDLE_NEW_LEAD,
        { leadId, templateWaitAttempt: attempt },
        { startAfter: new Date(Date.now() + TEMPLATE_WAIT_DELAY_MS) },
      );
      logger.info({ leadId, orgId: lead.orgId, attempt }, "handleNewLead: WhatsApp templates pending approval — deferring first contact");
      return;
    }

    // ── 4. Reachability check ─────────────────────────────────────────────────
    const reachability = checkReachability(lead);

    await db.lead.update({
      where: { id: leadId },
      data:  { reachabilityStatus: reachability.status },
    });
    await db.event.create({
      data: {
        orgId:  lead.orgId,
        leadId,
        type:   "REACHABILITY_CHECKED",
        meta:   { status: reachability.status, reason: reachability.reason },
      },
    });

    if (reachability.status === "SUSPECT") {
      logger.warn({ leadId, reason: reachability.reason }, "Suspect lead — responding anyway");
    }

    // ── 5. Build the first-contact message ─────────────────────────────────────
    // Leads are reached ONLY via WhatsApp now, which sends a pre-approved template
    // and IGNORES `body` — so there is NO billed Claude call on first contact. (The
    // AI conversation begins later, in qualifyLead, once the lead replies.)
    const subject = "We've received your enquiry";
    const body = "Thanks for your enquiry! We've received it and our team will contact you shortly.";
    logger.info({ leadId, channel: channel.name }, "WhatsApp template — no AI first-message (no Claude spend)");

    // ── 6. Send ───────────────────────────────────────────────────────────────
    let sent;
    try {
      sent = await channel.send({ to: lead, body, subject, leadId, waCreds });
    } catch (err) {
      // Rethrown so pg-boss retries. Without this event a lead whose retries ran out
      // sat at NEW with no JOB left and nothing on screen to say it was never messaged.
      const already = await db.event.findFirst({
        where:  { orgId: lead.orgId, leadId, type: "FAILED", meta: { path: ["reason"], equals: "send_failed" } },
        select: { id: true },
      });
      if (!already) {
        await db.event.create({
          data: { orgId: lead.orgId, leadId, type: "FAILED", meta: { reason: "send_failed", error: String(err).slice(0, 500) } },
        });
      }
      throw err;
    }
    const { channelMessageId, actualBody } = sent;
    // SMS/WhatsApp use pre-approved templates so the text delivered to the lead
    // may differ from the AI-generated body. Store what was actually sent.
    const storedBody = actualBody ?? body;
    respondedAt      = new Date();

    // ── 7. Commit atomically ──────────────────────────────────────────────────
    await db.$transaction(async (tx) => {
      const convo = await tx.conversation.upsert({
        where:  { leadId },
        update: {},
        create: { orgId: lead.orgId, leadId },
      });
      await tx.message.create({
        data: {
          orgId:          lead.orgId,
          conversationId: convo.id,
          direction:      "OUTBOUND",
          channel:        channel.name,
          body:           storedBody,
          metadata: channelMessageId ? { channelMessageId } : undefined,
        },
      });
      await tx.lead.update({
        where: { id: leadId },
        data:  { status: "CONTACTED", firstResponseAt: respondedAt },
      });
      await tx.event.create({
        data: {
          orgId:  lead.orgId,
          leadId,
          type:   "RESPONSE_SENT",
          meta: {
            channel:          channel.name,
            channelMessageId: channelMessageId ?? null,
            responseTimeMs:   respondedAt!.getTime() - lead.createdAt.getTime(),
          },
        },
      });
    });

    logger.info(
      { leadId, channel: channel.name, responseTimeMs: respondedAt!.getTime() - lead.createdAt.getTime() },
      "Auto-response sent"
    );
  } else {
    logger.info({ leadId }, "handleNewLead: Phase 1 already done — skipping to alert");
  }

  // ── Schedule follow-up sequence (idempotent — safe on every retry) ────────
  // Runs whether Phase 1 just fired or already ran: respondedAt is set either way.
  // @@unique([leadId, step]) in FollowUpStep prevents double-scheduling.
  if (respondedAt) {
    try {
      await scheduleFollowUps({
        leadId,
        orgId:     lead.orgId,
        orgConfig: lead.org.config,
        sentAt:    respondedAt,
      });
    } catch (err) {
      // Never fail the whole job over scheduling.
      logger.error({ leadId, err: String(err) }, "scheduleFollowUps failed — continuing");
    }
  }

  // NOTE: the owner is NOT alerted here anymore. Owner WhatsApp alerts now fire
  // only for HOT leads after classification (see qualifyLead.ts) — this matches
  // the "push only the hottest" product promise and cuts WhatsApp cost ~70%.
}
