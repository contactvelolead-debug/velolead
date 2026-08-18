/**
 * Appointment reminders (-24h and -2h).
 *
 * Indian clinics run a ~19% no-show rate; a confirmation plus a -24h/-2h WhatsApp
 * reminder sequence is the single cheapest thing that moves it. This job is the
 * reminder half.
 *
 * ── Ships DORMANT, turns on with no redeploy ─────────────────────────────────
 * A -24h reminder falls OUTSIDE WhatsApp's 24h session window, so it can only be
 * an approved template. Rather than block Phase 1 on Meta's approval queue, this
 * job degrades: it tries free-form first (free, and often possible for the -2h
 * one because the lead is still engaged), falls back to the template when that is
 * approved, and otherwise logs the skip and returns cleanly. The appointment, the
 * confirmation and the owner alert all still work. Approving the template flips
 * reminders on with no code change — same degrade-don't-crash shape as
 * templatesPending in handleNewLead.
 *
 * At-most-once via remindedAt24 / remindedAt2, stamped BEFORE the send — exactly
 * how FollowUpStep.sentAt guards a duplicate follow-up.
 */
import { db } from "@/db/prisma";
import { resolveNudgeConfig, isQuietHour, nextAllowedSendTime } from "@/core/org/nudgeConfig";
import { formatSlotLabel } from "@/core/booking/generateSlots";
import { isOptedOut } from "@/core/leads/optOut";
import { cleanLeadName, templateGreetingName } from "@/core/leads/leadName";
import { sendWAText } from "@/messaging/whatsapp/sendWaText";
import { getProvider } from "@/messaging/whatsapp/providers";
import { resolveWaTransport, pickTemplate, bookingTemplatesApproved } from "@/messaging/whatsapp/waCreds";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES, type SendAppointmentReminderPayload } from "@/queue/jobs";
import { logger } from "@/lib/logger";
import type { OrgLanguage } from "@prisma/client";

function buildReminderText(name: string | null, label: string, language: OrgLanguage): string {
  const first = cleanLeadName(name);
  if (language === "EN") return `⏰ Reminder${first ? `, ${first}` : ""} — we're speaking ${label}. See you then!`;
  if (language === "HI") return `⏰ याद दिला दें${first ? `, ${first}` : ""} — ${label} बात होनी है। मिलते हैं!`;
  return `⏰ Reminder${first ? `, ${first}` : ""} — aapka time ${label} par set hai. Milte hain!`;
}

export async function sendAppointmentReminder({
  appointmentId,
  kind,
}: SendAppointmentReminderPayload): Promise<void> {
  const appt = await db.appointment.findUnique({
    where:  { id: appointmentId },
    select: {
      id: true, orgId: true, status: true, scheduledFor: true,
      remindedAt24: true, remindedAt2: true,
      lead: { select: { id: true, name: true, phone: true, org: { select: { config: true, language: true } } } },
    },
  });
  if (!appt) return; // appointment gone — stop the chain

  const marker = kind === "T24" ? "remindedAt24" : "remindedAt2";
  if (appt[marker]) {
    logger.info({ appointmentId, kind }, "appointmentReminder: already sent — skipping");
    return;
  }
  if (appt.status !== "CONFIRMED") {
    logger.info({ appointmentId, kind, status: appt.status }, "appointmentReminder: no longer confirmed — skipping");
    return;
  }
  if (!appt.scheduledFor) return;

  const now = new Date();
  if (appt.scheduledFor.getTime() <= now.getTime()) {
    logger.info({ appointmentId, kind }, "appointmentReminder: appointment already started — skipping");
    return;
  }

  const lead = appt.lead;
  if (!lead.phone) return;
  if (await isOptedOut(appt.orgId, lead.phone)) {
    logger.info({ appointmentId }, "appointmentReminder: lead opted out — not sending");
    return;
  }

  // ── Quiet hours ──────────────────────────────────────────────────────────
  // A 9:00 AM appointment must not produce a 7:00 AM reminder. Hold it until the
  // window opens — unless that would land after the appointment itself, in which
  // case the reminder has no purpose and is dropped rather than sent late.
  const nudgeCfg = resolveNudgeConfig(lead.org.config);
  if (isQuietHour(now, nudgeCfg.quietHours)) {
    const resumeAt = nextAllowedSendTime(now, nudgeCfg.quietHours);
    if (resumeAt.getTime() >= appt.scheduledFor.getTime()) {
      logger.info({ appointmentId, kind }, "appointmentReminder: quiet hours run past the appointment — dropping");
      return;
    }
    await bossReady;
    await boss.send(JOB_NAMES.SEND_APPOINTMENT_REMINDER, { appointmentId, kind }, { startAfter: resumeAt });
    logger.info({ appointmentId, kind, resumeAt: resumeAt.toISOString() }, "appointmentReminder: held for quiet hours");
    return;
  }

  const waCreds = await getOrgWhatsAppCreds(appt.orgId);
  const label   = formatSlotLabel(appt.scheduledFor, now);
  const text    = buildReminderText(lead.name, label, lead.org.language);
  const waPhone = lead.phone.replace(/^\+/, "").replace(/[\s-]/g, "");

  // Stamp BEFORE sending. A duplicate reminder is worse than a missed one: it
  // reads as a broken bot and costs WhatsApp quality rating.
  await db.appointment.update({ where: { id: appointmentId }, data: { [marker]: now } });

  // 1. Free-form — costs nothing and needs no approval. Works whenever the lead's
  //    24h window is still open, which is common for the -2h reminder.
  let via: "text" | "template" | null = null;
  if (await sendWAText(waPhone, text, waCreds)) {
    via = "text";
  } else if (bookingTemplatesApproved(waCreds)) {
    // 2. Template — the only option outside the window.
    const transport = resolveWaTransport(waCreds);
    if (transport) {
      try {
        await getProvider(waCreds).sendTemplate({
          to:           waPhone,
          templateName: pickTemplate(waCreds, "appointmentReminder") || "velolead_appointment_reminder",
          language:     transport.templateLanguage,
          bodyParams:   [templateGreetingName(lead.name), label],
        });
        via = "template";
      } catch (err) {
        logger.warn({ appointmentId, kind, err: String(err) }, "appointmentReminder: template send failed");
      }
    }
  } else {
    logger.info(
      { appointmentId, kind, orgId: appt.orgId },
      "appointmentReminder: reminder template not approved yet — skipping (booking itself is unaffected)",
    );
  }

  if (!via) return; // nothing delivered; marker stays set so we don't retry-storm

  await db.event.create({
    data: {
      orgId: appt.orgId, leadId: lead.id, type: "APPOINTMENT_REMINDED",
      meta:  { appointmentId, kind, via, scheduledFor: appt.scheduledFor.toISOString() },
    },
  });
  logger.info({ appointmentId, kind, via }, "appointmentReminder: sent");
}
