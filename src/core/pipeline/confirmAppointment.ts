/**
 * Flow B — the lead picks one of the offered times and the deal is locked.
 *
 * Runs from qualifyLead BEFORE classification: if the lead is answering a slot
 * offer, that answer is the whole meaning of the message. If they did not pick
 * anything, this returns false and the caller falls through to normal
 * qualification — a miss is never a dead end.
 *
 * ── The two invariants that matter ───────────────────────────────────────────
 * 1. The confirmation message is a FIXED string. This is the one message that
 *    creates an obligation the business must honour, so it is never improvised
 *    by a model (Moffatt v. Air Canada, 2024).
 * 2. Two leads replying "1" at the same instant must not both get the last seat.
 *    The capacity re-count runs inside a transaction-scoped Postgres advisory
 *    lock keyed on (orgId, slot) — the same pg_try_advisory_xact_lock pattern
 *    withCronLock uses, so it auto-releases on commit with no manual unlock.
 */
import type { OrgLanguage } from "@prisma/client";
import { db } from "@/db/prisma";
import { resolveBookingConfig } from "@/core/org/bookingConfig";
import { formatSlotLabel, formatSlotLabelEn, generateSlots } from "@/core/booking/generateSlots";
import { countSlotHolders, countDayConfirmed, loadSlotUsage } from "@/core/booking/capacity";
import { parseSlotChoice } from "@/ai/slotChoiceParser";
import { cleanLeadName, templateGreetingName } from "@/core/leads/leadName";
import { BOOKING_LOCK_NAMESPACE, bookingSlotLockKey } from "@/queue/withCronLock";
import { sendWAText } from "@/messaging/whatsapp/sendWaText";
import { isOptedOut } from "@/core/leads/optOut";
import { getProvider } from "@/messaging/whatsapp/providers";
import {
  resolveWaTransport,
  pickTemplate,
  bookingTemplatesApproved,
  type WhatsAppSendCreds,
} from "@/messaging/whatsapp/waCreds";
import { resolveOwnerAlertPhone } from "@/core/org/ownerNotify";
import { ownerWhatsappEnvDefault } from "@/core/org/ownerEnvFallback";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES } from "@/queue/jobs";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

const T24_MS = 24 * 60 * 60 * 1000;
const T2_MS  =  2 * 60 * 60 * 1000;

interface ConfirmArgs {
  lead: {
    id:    string;
    orgId: string;
    name:  string | null;
    phone: string | null;
    org:   { config: unknown; language: OrgLanguage };
  };
  /** The lead's latest inbound text — the reply we are interpreting. */
  text:    string;
  waCreds: WhatsAppSendCreds | null;
  now?:    Date;
}

// ── Fixed copy ───────────────────────────────────────────────────────────────

/** The obligation-creating message. Fixed wording, owner-authorised time. */
export function buildConfirmationMessage(
  leadName: string | null,
  label:    string,
  language: OrgLanguage,
): string {
  const name = cleanLeadName(leadName);
  if (language === "EN") {
    return `✅ Confirmed${name ? `, ${name}` : ""} — ${label}. We'll contact you then. Reply here if you need to change it.`;
  }
  if (language === "HI") {
    return `✅ कन्फर्म${name ? `, ${name}` : ""} — ${label}. हम आपको उसी समय संपर्क करेंगे। बदलाव चाहिए तो यहीं reply कीजिए।`;
  }
  return `✅ Confirm ho gaya${name ? `, ${name}` : ""} — ${label}. Hum aapko us waqt contact karenge. Koi change chahiye toh yahin reply kar dijiye.`;
}

/** Sent when the chosen slot filled up between the offer and the reply. */
function buildSlotGoneMessage(labels: string[], language: OrgLanguage): string {
  if (language === "EN") {
    return ["Sorry — that time was just taken. These are still open:", "",
      ...labels.map((l, i) => `${i + 1}. ${l}`), "", "Reply with a number."].join("\n");
  }
  if (language === "HI") {
    return ["माफ़ कीजिए — वह समय अभी-अभी बुक हो गया। ये अभी खाली हैं:", "",
      ...labels.map((l, i) => `${i + 1}. ${l}`), "", "नंबर भेज दीजिए।"].join("\n");
  }
  return ["Sorry — wo time abhi book ho gaya 😔 Ye abhi available hain:", "",
    ...labels.map((l, i) => `${i + 1}. ${l}`), "", "Number reply kar dijiye 👇"].join("\n");
}

// ── Owner notification ───────────────────────────────────────────────────────

/**
 * Tell the owner a time is locked.
 *
 * Free-form FIRST: the owner's own 24h window is usually open (they send
 * won/lost/called commands to this number), and a service message inside the
 * window costs nothing. We do not try to compute whether the window is open —
 * owner commands are not stored as Message rows, so there is nothing reliable to
 * compute from. Instead we let the provider answer: a free-form send outside the
 * window fails, and we fall back to a template.
 */
async function notifyOwnerBooked(
  lead:     { id: string; orgId: string; name: string | null; phone: string | null; org: { config: unknown } },
  slot:     Date,
  now:      Date,
  waCreds:  WhatsAppSendCreds | null,
): Promise<"whatsapp_text" | "template" | null> {
  // Null when unset OR when it is the business number itself (undeliverable).
  const ownerPhone = resolveOwnerAlertPhone(lead.org.config, ownerWhatsappEnvDefault(), waCreds);
  if (!ownerPhone) return null;

  const label   = formatSlotLabelEn(slot, now);
  const who     = cleanLeadName(lead.name) ?? "Lead";
  const viewUrl = `${env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "")}/leads/${lead.id}`;

  const text =
    `📅 Confirmed — ${who}, ${label}\n` +
    `${lead.phone ?? "—"}\n` +
    `Can't make it? Reply: cancel\n` +
    `${viewUrl}`;

  if (await sendWAText(ownerPhone, text, waCreds)) return "whatsapp_text";

  // Window closed (or the text send failed) → template.
  const transport = resolveWaTransport(waCreds);
  if (!transport) return null;

  // Prefer the purpose-built template once approved; otherwise reuse the existing
  // 4-param owner alert with the time in {{3}} — no new approval needed for that.
  const useBooking = bookingTemplatesApproved(waCreds);
  const templateName = useBooking
    ? pickTemplate(waCreds, "appointmentConfirmed") || "velolead_appointment_confirmed"
    : pickTemplate(waCreds, "ownerAlert") || env.WHATSAPP_OWNER_TEMPLATE_NAME || "velolead_owner_alert";
  const bodyParams = useBooking
    ? [templateGreetingName(lead.name, who), label]
    : [who, lead.phone ?? "—", `📅 Confirmed — ${label}`, viewUrl];

  try {
    await getProvider(waCreds).sendTemplate({
      to: ownerPhone, templateName, language: transport.templateLanguage, bodyParams,
    });
    return "template";
  } catch (err) {
    logger.warn({ leadId: lead.id, err: String(err) }, "confirmAppointment: owner template notify failed");
    return null;
  }
}

// ── Reminder scheduling ──────────────────────────────────────────────────────

async function scheduleReminders(appointmentId: string, slot: Date, now: Date): Promise<number> {
  await bossReady;
  let scheduled = 0;
  for (const [kind, lead] of [["T24", T24_MS], ["T2", T2_MS]] as const) {
    const fireAt = new Date(slot.getTime() - lead);
    // A booking made inside the reminder window simply skips that reminder —
    // never fires it immediately, which would read as a duplicate confirmation.
    if (fireAt.getTime() <= now.getTime()) continue;
    await boss.send(
      JOB_NAMES.SEND_APPOINTMENT_REMINDER,
      { appointmentId, kind },
      { startAfter: fireAt, retryLimit: 2, retryDelay: 300, retryBackoff: true },
    );
    scheduled++;
  }
  return scheduled;
}

// ── Main ─────────────────────────────────────────────────────────────────────

/**
 * @returns true when a time was locked (caller should skip normal qualification),
 *          false when there was nothing to confirm or the lead didn't pick.
 */
export async function confirmAppointment({
  lead,
  text,
  waCreds,
  now = new Date(),
}: ConfirmArgs): Promise<boolean> {
  const cfg = resolveBookingConfig(lead.org.config);
  const holdCutoff = new Date(now.getTime() - cfg.holdMinutes * 60_000);

  // Is this lead mid-offer? Only a live PROPOSED hold counts.
  const appointment = await db.appointment.findFirst({
    // orgId is on the query, not inferred from the lead — same reason as above.
    where:   { orgId: lead.orgId, leadId: lead.id, status: "PROPOSED", createdAt: { gt: holdCutoff } },
    orderBy: { createdAt: "desc" },
    select:  { id: true, proposedSlots: true, reofferCount: true, durationMins: true },
  });
  if (!appointment) return false;

  const offeredIso = Array.isArray(appointment.proposedSlots)
    ? (appointment.proposedSlots as unknown[]).filter((v): v is string => typeof v === "string")
    : [];
  if (offeredIso.length === 0) return false;

  const offeredSlots  = offeredIso.map((iso) => new Date(iso));
  const offeredLabels = offeredSlots.map((s) => formatSlotLabel(s, now));

  const choice = await parseSlotChoice(text, offeredLabels);
  if (choice.index === null) {
    // Not a pick — normal qualification continues. The hint (if any) is not used
    // to re-offer unprompted: an unsolicited second offer reads as pushy, and the
    // lead's message still deserves a real answer from the conversational reply.
    logger.info({ leadId: lead.id, via: choice.via }, "confirmAppointment: no slot chosen — falling through to qualification");
    return false;
  }

  const slot = offeredSlots[choice.index];
  if (!slot || Number.isNaN(slot.getTime())) return false;

  // A slot that has since passed can never be confirmed.
  if (slot.getTime() <= now.getTime()) {
    logger.info({ leadId: lead.id }, "confirmAppointment: chosen slot already passed — falling through");
    return false;
  }

  // ── Capacity re-check under a per-slot advisory lock ──────────────────────
  const lockKey = bookingSlotLockKey(lead.orgId, slot.toISOString());
  const outcome = await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(${BOOKING_LOCK_NAMESPACE}::int, ${lockKey}::int) AS locked
    `;
    // Another confirm holds this exact slot right now. Treating that as "full" is
    // the safe read: at worst we re-offer a slot that was in fact still free.
    if (!rows[0]?.locked) return "full" as const;

    const [holders, dayCount] = await Promise.all([
      countSlotHolders(lead.orgId, slot, cfg.holdMinutes, appointment.id, now, tx),
      countDayConfirmed(lead.orgId, slot, appointment.id, tx),
    ]);
    if (holders >= cfg.maxPerSlot) return "full" as const;
    if (dayCount >= cfg.maxPerDay) return "full" as const;

    await tx.appointment.update({
      where: { id: appointment.id },
      data:  { status: "CONFIRMED", scheduledFor: slot, confirmedAt: now },
    });
    return "ok" as const;
  });

  if (outcome === "full") {
    return handleSlotGone({ lead, appointment, cfg, waCreds, now });
  }

  // ── Locked. Everything below is best-effort and must not undo the booking ──
  const leadLabel = formatSlotLabel(slot, now);
  const body      = buildConfirmationMessage(lead.name, leadLabel, lead.org.language);

  if (lead.phone && !(await isOptedOut(lead.orgId, lead.phone))) {
    const waPhone = lead.phone.replace(/^\+/, "").replace(/[\s-]/g, "");
    const waId = await sendWAText(waPhone, body, waCreds);
    if (waId) {
      const convo = await db.conversation.upsert({
        where: { leadId: lead.id }, update: {}, create: { orgId: lead.orgId, leadId: lead.id },
      });
      await db.message.create({
        data: {
          orgId: lead.orgId, conversationId: convo.id, direction: "OUTBOUND", channel: "whatsapp",
          body, metadata: { channelMessageId: waId, source: "appointment_confirmation", appointmentId: appointment.id },
        },
      });
    } else {
      logger.warn({ leadId: lead.id }, "confirmAppointment: confirmation send failed — booking stands, owner still notified");
    }
  }

  // The appointment is already CONFIRMED and the lead has been told, so from here
  // nothing may throw away the record of it. Notifying the owner and scheduling
  // reminders both reach the network (WhatsApp, pg-boss); a failure in either used
  // to bubble out BEFORE APPOINTMENT_BOOKED was written, leaving a booking that
  // exists in the Appointment table but appears nowhere in the lead's history —
  // and, on a job retry, a second confirmation to the lead.
  //
  // Both are best-effort. What actually went wrong is recorded in the event, so a
  // booking with no reminders is visible rather than silently unprotected.
  let ownerVia: Awaited<ReturnType<typeof notifyOwnerBooked>> = null;
  let reminders = 0;
  const sideEffectErrors: string[] = [];

  try {
    ownerVia = await notifyOwnerBooked(lead, slot, now, waCreds);
  } catch (err) {
    sideEffectErrors.push(`ownerNotify: ${String(err)}`);
    logger.error({ leadId: lead.id, err: String(err) }, "confirmAppointment: owner notify threw — booking stands");
  }

  try {
    reminders = await scheduleReminders(appointment.id, slot, now);
  } catch (err) {
    sideEffectErrors.push(`reminders: ${String(err)}`);
    logger.error({ leadId: lead.id, err: String(err) }, "confirmAppointment: reminder scheduling threw — booking stands");
  }

  await db.event.create({
    data: {
      orgId: lead.orgId, leadId: lead.id, type: "APPOINTMENT_BOOKED",
      meta: {
        appointmentId: appointment.id,
        scheduledFor:  slot.toISOString(),
        via:           choice.via,
        ownerNotified: ownerVia,
        reminders,
        ...(sideEffectErrors.length ? { sideEffectErrors } : {}),
      },
    },
  });

  logger.info(
    { leadId: lead.id, appointmentId: appointment.id, slot: slot.toISOString(), ownerVia, reminders },
    "confirmAppointment: time locked",
  );
  return true;
}

/**
 * The chosen slot filled between offer and reply.
 *
 * Re-offer EXACTLY ONCE. An unbounded re-offer loop against a hesitant lead is a
 * block-and-report risk, and WhatsApp quality rating is the whole account.
 */
async function handleSlotGone({
  lead, appointment, cfg, waCreds, now,
}: {
  lead:        ConfirmArgs["lead"];
  appointment: { id: string; reofferCount: number };
  cfg:         ReturnType<typeof resolveBookingConfig>;
  waCreds:     WhatsAppSendCreds | null;
  now:         Date;
}): Promise<boolean> {
  if (appointment.reofferCount >= 1 || !lead.phone) {
    logger.info({ leadId: lead.id }, "confirmAppointment: slot gone and re-offer budget spent — falling through to owner");
    return false;
  }

  const horizonEnd = new Date(now.getTime() + cfg.horizonDays * 86_400_000);
  const usage = await loadSlotUsage(lead.orgId, horizonEnd, cfg.holdMinutes, now);
  const { slots } = generateSlots(cfg, now, usage);

  if (slots.length === 0) {
    await db.event.create({
      data: { orgId: lead.orgId, leadId: lead.id, type: "APPOINTMENT_NO_CAPACITY", meta: { reason: "fully_booked", stage: "reoffer" } },
    });
    return false; // owner alert carries it from here
  }

  if (await isOptedOut(lead.orgId, lead.phone)) return false; // owner alert carries it from here

  const labels = slots.map((s) => formatSlotLabel(s, now));
  const waPhone = lead.phone.replace(/^\+/, "").replace(/[\s-]/g, "");
  const waId = await sendWAText(waPhone, buildSlotGoneMessage(labels, lead.org.language), waCreds);
  if (!waId) return false;

  await db.appointment.update({
    where: { id: appointment.id },
    data:  { proposedSlots: slots.map((s) => s.toISOString()), reofferCount: { increment: 1 }, createdAt: now },
  });

  await db.event.create({
    data: {
      orgId: lead.orgId, leadId: lead.id, type: "APPOINTMENT_PROPOSED",
      meta: { appointmentId: appointment.id, slots: slots.map((s) => s.toISOString()), labels, reoffer: true },
    },
  });

  logger.info({ leadId: lead.id, appointmentId: appointment.id }, "confirmAppointment: slot taken — re-offered once");
  return true; // handled: the lead got a real answer, so skip normal qualification
}
