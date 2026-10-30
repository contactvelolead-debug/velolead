/**
 * Aggressive owner-reminder loop for a HOT lead.
 *
 * After the first WhatsApp owner alert (alertSalesperson), this job re-pings the
 * owner on a PER-ORG interval UNTIL they HANDLE the lead — i.e. mark it
 * QUALIFIED / CONVERTED / DISQUALIFIED (the owner WhatsApp commands called / won /
 * lost set exactly these). It self-reschedules the next reminder each time, and
 * gives up after the org's attempt budget so it never pings for days. So a hot lead
 * is never silently lost — the owner keeps getting buzzed until they act.
 *
 * Cadence, attempt budget and quiet hours come from Organization.config.nudge (see
 * @/core/org/nudgeConfig). Reminders held during quiet hours do NOT consume an
 * attempt, so an overnight lead still has its full budget when the owner wakes up.
 */
import { db } from "@/db/prisma";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES, type NudgeOwnerPayload } from "@/queue/jobs";
import { sendWhatsAppOwnerAlert, extractEnquiry } from "@/core/pipeline/alertSalesperson";
import { resolveOwnerAlertPhone, ownerNumberIsBusinessNumber } from "@/core/org/ownerNotify";
import { ownerWhatsappEnvDefault } from "@/core/org/ownerEnvFallback";
import { resolveNudgeConfig, isQuietHour, nextAllowedSendTime } from "@/core/org/nudgeConfig";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import { isAiPaused } from "@/core/leads/humanTakeover";
import { hasWhatsApp } from "@/messaging/whatsapp/waCreds";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

// The owner has dealt with the lead once it reaches any of these — set by their
// WhatsApp commands: called → QUALIFIED, won → CONVERTED, lost → DISQUALIFIED.
const HANDLED_STATUSES = new Set(["QUALIFIED", "CONVERTED", "DISQUALIFIED"]);

export async function nudgeOwner({ leadId, attempt }: NudgeOwnerPayload): Promise<void> {
  const lead = await db.lead.findUnique({
    where:   { id: leadId },
    include: { org: true },
  });
  if (!lead) return; // lead gone — stop the chain

  const cfg = resolveNudgeConfig(lead.org.config);

  // ── Stop conditions ──────────────────────────────────────────────────────
  if (!cfg.enabled) {
    logger.info({ leadId, attempt }, "nudgeOwner: reminders disabled for this org — stopping");
    return;
  }
  if (HANDLED_STATUSES.has(lead.status)) {
    logger.info({ leadId, status: lead.status, attempt }, "nudgeOwner: lead handled — stopping reminders");
    return;
  }
  // The owner is already talking to this lead themselves (humanTakeover.ts) —
  // re-pinging them to "call this lead" would be noise.
  if (isAiPaused(lead)) {
    logger.info({ leadId, attempt, via: lead.aiPausedReason }, "nudgeOwner: owner has taken over the conversation — stopping reminders");
    return;
  }
  if (attempt > cfg.maxAttempts) {
    logger.info({ leadId, attempt, maxAttempts: cfg.maxAttempts }, "nudgeOwner: max reminders reached — stopping");
    return;
  }

  // ── An upcoming booked appointment pauses the nudges ─────────────────────
  // The owner has a locked time with this lead; buzzing them every 30 minutes
  // until then is noise, and noise is what gets Velolead muted.
  //
  // Deliberately only while the appointment is still in the FUTURE. Once the
  // time passes, nudging resumes — an owner who no-showed still has to mark the
  // lead won/lost/called, and that is exactly when they most need chasing.
  const upcoming = await db.appointment.findFirst({
    where:  { leadId, status: "CONFIRMED", scheduledFor: { gt: new Date() } },
    select: { scheduledFor: true },
  });
  if (upcoming) {
    await bossReady;
    // Resume shortly after the appointment, not on the normal interval, so the
    // chain survives without pinging through the meeting itself.
    const resumeAt = new Date((upcoming.scheduledFor as Date).getTime() + cfg.intervalMinutes * 60_000);
    await boss.send(JOB_NAMES.NUDGE_OWNER, { leadId, attempt }, { startAfter: resumeAt });
    logger.info(
      { leadId, attempt, resumeAt: resumeAt.toISOString() },
      "nudgeOwner: appointment booked — reminders paused until after it (attempt not consumed)",
    );
    return;
  }

  // ── Re-ping the owner on WhatsApp ────────────────────────────────────────
  const waCreds    = await getOrgWhatsAppCreds(lead.orgId);
  const ownerPhone = resolveOwnerAlertPhone(lead.org.config, ownerWhatsappEnvDefault(), waCreds);
  if (!ownerPhone || !hasWhatsApp(waCreds)) {
    // This ENDS the chain permanently, on a HOT lead. A log line alone left the
    // lead looking like it was being chased when nothing would ever chase it
    // again — and a hot lead nobody follows up is the single most expensive
    // thing this product can get wrong. Record it once, on the lead.
    logger.warn({ leadId }, "nudgeOwner: owner WhatsApp not available — stopping reminders");
    await db.event.create({
      data: {
        orgId: lead.orgId, leadId, type: "FAILED",
        meta: {
          step:   "owner_nudge",
          reason: ownerPhone
            ? "no_whatsapp_credentials"
            : ownerNumberIsBusinessNumber(lead.org.config, ownerWhatsappEnvDefault(), waCreds)
              ? "owner_number_is_business_number" // can't message a number from itself
              : "no_owner_number",
          attempt,
        },
      },
    }).catch(() => undefined);
    return; // can't nudge without an owner number + WhatsApp
  }

  // ── Quiet hours ──────────────────────────────────────────────────────────
  // Hold the reminder until the window opens and DON'T burn an attempt — otherwise
  // an overnight HOT lead would exhaust its whole budget while the owner slept and
  // arrive at zero reminders left in the morning.
  const now = new Date();
  if (isQuietHour(now, cfg.quietHours)) {
    const resumeAt = nextAllowedSendTime(now, cfg.quietHours);
    await bossReady;
    await boss.send(JOB_NAMES.NUDGE_OWNER, { leadId, attempt }, { startAfter: resumeAt });
    logger.info(
      { leadId, attempt, resumeAt: resumeAt.toISOString() },
      "nudgeOwner: quiet hours — reminder held until the window opens (attempt not consumed)",
    );
    return;
  }

  try {
    const nudgeWaMessageId = await sendWhatsAppOwnerAlert({ lead, enquiry: extractEnquiry(lead.rawPayload), ownerPhone, waCreds });
    logger.info({ leadId, attempt, to: ownerPhone }, "nudgeOwner: re-pinged owner about HOT lead");
    // Record it. Only the FIRST alert wrote an ALERTED event, so the lead's
    // history showed one ping and then nothing, however many reminders actually
    // went out — the owner-alert chain was unreadable from the dashboard, and
    // the id needed to match an owner's reply back to this lead was thrown away.
    await db.event.create({
      data: {
        orgId: lead.orgId, leadId, type: "ALERTED",
        meta: { via: "whatsapp", nudge: true, attempt, ownerPhone, ownerWaMessageId: nudgeWaMessageId ?? null },
      },
    }).catch(() => undefined);
  } catch (err) {
    // A failed re-ping must not kill the chain — try again next interval.
    logger.warn({ leadId, attempt, err: String(err) }, "nudgeOwner: reminder send failed — retrying next interval");
  }

  // ── Schedule the next reminder ───────────────────────────────────────────
  await bossReady;
  await boss.send(
    JOB_NAMES.NUDGE_OWNER,
    { leadId, attempt: attempt + 1 },
    { startAfter: new Date(Date.now() + cfg.intervalMinutes * 60_000) },
  );
}
