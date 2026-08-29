/**
 * Executes an owner command received via WhatsApp.
 *
 * ── COMMAND GRAMMAR (forgiving, case-insensitive) ─────────────────────────────
 *
 * STATUS COMMANDS — update the lead's status in the database:
 *
 *   won | win | converted | sale | deal | closed
 *     → status = CONVERTED  (you closed the deal 🎉)
 *
 *   lost | lose | junk | spam | fake | not interested | reject | disqualif
 *     → status = DISQUALIFIED  (lead is a dud)
 *
 *   called | call done | spoke | contacted | follow up done
 *     → status = QUALIFIED  (you spoke with them, real interest confirmed)
 *
 *   skip | snooze | later | not now
 *     → no change; owner receives an ack ("noted")
 *
 * RELAY COMMAND — anything else is forwarded to the lead:
 *
 *   "Can you come to the site on Sunday at 11am?"
 *     → Message sent to the lead via WhatsApp / SMS
 *     → Saved as an OUTBOUND Message in the Conversation
 *     → Owner receives ack: "✓ Sent to Arjun."
 *
 * ── REPLIES ──────────────────────────────────────────────────────────────────
 * After every command the owner gets a WhatsApp text ack (free-form session
 * message — works because the owner just texted us within the last 24 hours).
 */
import { db } from "@/db/prisma";
import type { LeadStatus } from "@prisma/client";
import { sendWAText } from "@/messaging/whatsapp/sendWaText";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import type { WhatsAppSendCreds } from "@/messaging/whatsapp/waCreds";
import { formatSlotLabel, formatSlotLabelEn } from "@/core/booking/generateSlots";
import { logger } from "@/lib/logger";
import type { ProcessOwnerCmdPayload } from "@/queue/jobs";

// ── Command parsing ───────────────────────────────────────────────────────────

type ParsedCommand =
  | { kind: "STATUS";  status: LeadStatus }
  | { kind: "RELAY";   message: string }
  | { kind: "SNOOZE" }
  | { kind: "CANCEL" };

/** Exported for tests — the grammar is a safety surface, not an implementation detail. */
export function parseCommand(raw: string): ParsedCommand {
  const t = raw.trim().toLowerCase();

  // Checked FIRST: "cancel" must never fall through to RELAY, which would forward
  // the word "cancel" to the customer as if the owner had typed them a message.
  // This is the owner's escape hatch from an appointment the AI booked, so it has
  // to work on the first try (safety invariant #4).
  if (/^(cancel|cancell|reschedul|postpone|can'?t make|nahi ho payega)/.test(t))
    return { kind: "CANCEL" };

  if (/^(won?|converted?|sale|deal|closed)/.test(t))
    return { kind: "STATUS", status: "CONVERTED" };

  if (/^(lost?|lose|junk|spam|fake|not interested|reject|disqualif)/.test(t))
    return { kind: "STATUS", status: "DISQUALIFIED" };

  if (/^(call(ed)?( done)?|spoke|contacted?|follow.?up( done)?)/.test(t))
    return { kind: "STATUS", status: "QUALIFIED" };

  if (/^(skip|snooze|later|not now|remind)/.test(t))
    return { kind: "SNOOZE" };

  return { kind: "RELAY", message: raw.trim() };
}

// ── Relay to lead ─────────────────────────────────────────────────────────────

async function relayToLead(
  lead: { id: string; orgId: string; name: string | null; phone: string | null },
  message: string,
  waCreds: WhatsAppSendCreds | null,
): Promise<string> {
  if (!lead.phone) return "Lead has no phone number — relay skipped.";

  // Normalise for WA (digits only, with country code)
  const waPhone = lead.phone.replace(/^\+/, "").replace(/[\s\-]/g, "");

  // Try WA free-form (works within 24 h after lead's last reply). Uses the org's
  // OWN WhatsApp number (env fallback only in dev) — never another org's identity.
  const waId = await sendWAText(waPhone, message, waCreds);

  if (waId) {
    // Record as outbound message in the conversation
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
        body:           message,
        metadata:       { channelMessageId: waId, source: "owner_relay" },
      },
    });
    return `✓ Sent to ${lead.name ?? "lead"} via WhatsApp.`;
  }

  return `Could not deliver — lead's WhatsApp session may have expired (> 24 h since last reply). Open the lead in the dashboard to send a new message.`;
}

// ── Cancel a booked appointment ───────────────────────────────────────────────

/**
 * Safety invariant #4: the owner is out of the critical path but still in control.
 * The AI can lock a time without them, so they must be able to unlock it with one
 * word — and the LEAD must be told, or the business has silently broken a promise
 * it made in writing.
 */
async function cancelAppointmentForLead(
  lead:    { id: string; orgId: string; name: string | null; phone: string | null },
  waCreds: WhatsAppSendCreds | null,
): Promise<string> {
  const appt = await db.appointment.findFirst({
    where:   { leadId: lead.id, orgId: lead.orgId, status: { in: ["CONFIRMED", "PROPOSED"] } },
    orderBy: { createdAt: "desc" },
    select:  { id: true, status: true, scheduledFor: true },
  });
  if (!appt) return `No booked time found for ${lead.name ?? "this lead"}.`;

  const now = new Date();
  await db.appointment.update({
    where: { id: appt.id },
    data:  { status: "CANCELLED", cancelledAt: now },
  });
  await db.event.create({
    data: {
      orgId: lead.orgId, leadId: lead.id, type: "APPOINTMENT_CANCELLED",
      meta:  { appointmentId: appt.id, by: "owner", scheduledFor: appt.scheduledFor?.toISOString() ?? null },
    },
  });

  // Tell the lead. Best-effort: the cancellation itself already stands, and the
  // scheduled reminder jobs re-read status and will skip on their own.
  let leadTold = false;
  if (lead.phone && appt.status === "CONFIRMED" && appt.scheduledFor) {
    const label = formatSlotLabel(appt.scheduledFor, now);
    const waPhone = lead.phone.replace(/^\+/, "").replace(/[\s-]/g, "");
    leadTold = !!(await sendWAText(
      waPhone,
      `Sorry — humein ${label} ka time cancel karna pad raha hai. Hum aapse jaldi naya time confirm karenge. 🙏`,
      waCreds,
    ));
  }

  const when = appt.scheduledFor ? ` (${formatSlotLabelEn(appt.scheduledFor, now)})` : "";
  return leadTold
    ? `✓ Cancelled ${lead.name ?? "lead"}'s appointment${when}. They've been told.`
    : `✓ Cancelled ${lead.name ?? "lead"}'s appointment${when}. Could not message them — please call.`;
}

// ── Main handler ──────────────────────────────────────────────────────────────

export async function processOwnerCommand({
  orgId,
  leadId,
  command,
  ownerPhone,
  matchedBy,
  candidates,
}: ProcessOwnerCmdPayload): Promise<void> {
  // Ack-to-owner always goes from THIS org's own WhatsApp number (env fallback in
  // dev only). Resolved from orgId so we can reply even with no lead in hand.
  const waCreds = await getOrgWhatsAppCreds(orgId);

  // ── No confident target ───────────────────────────────────────────────────
  // Previously an unresolvable command was dropped in silence and the owner had no
  // idea why nothing happened — or worse, it was applied to whichever lead happened
  // to be alerted most recently. Now we say exactly what to do instead.
  if (!leadId) {
    const guidance = candidates?.length
      ? `Which lead did you mean?\n${candidates
          .map((c, i) => `${i + 1}. ${c.name ?? "Unknown"}`)
          .join("\n")}\n\nReply by *quoting* that lead's alert message (long-press → Reply), then type your command.`
      : `I couldn't match that to a recent lead. Reply by *quoting* the lead's alert message (long-press → Reply), then type your command — e.g. "called", "won", "lost".`;

    await sendWAText(ownerPhone, guidance, waCreds);
    logger.info(
      { orgId, ownerPhone, command, candidateCount: candidates?.length ?? 0 },
      "processOwnerCommand: no confident lead target — guidance sent",
    );
    return;
  }

  // findFirst + orgId (not findUnique) so the tenant scope is enforced in the query.
  const lead = await db.lead.findFirst({
    where:  { id: leadId, orgId },
    select: { id: true, orgId: true, name: true, phone: true, status: true },
  });

  if (!lead) {
    logger.error({ orgId, leadId }, "processOwnerCommand: lead not found in org");
    return;
  }

  const parsed = parseCommand(command);
  logger.info({ leadId, command, kind: parsed.kind, matchedBy }, "processOwnerCommand");

  const leadLabel = lead.name ?? "Lead";
  let ack: string;

  switch (parsed.kind) {
    case "STATUS": {
      // Scoped by orgId as well as id, matching qualifyLead. leadId comes from
      // resolveOwnerReplyTarget, which is already org-scoped, so this is not a
      // live hole — it keeps the tenant guarantee LOCAL to the write instead of
      // resting on every caller staying correct. A mismatch updates zero rows.
      await db.lead.updateMany({
        where: { id: leadId, orgId: lead.orgId },
        data:  { status: parsed.status },
      });
      await db.event.create({
        data: {
          orgId:  lead.orgId,
          leadId,
          type:   "CLASSIFIED",
          meta:   { source: "owner_command", command, status: parsed.status, matchedBy: matchedBy ?? null },
        },
      });
      const emoji = parsed.status === "CONVERTED" ? "🎉" : parsed.status === "DISQUALIFIED" ? "🗑" : "✓";
      ack = `${emoji} ${leadLabel} marked as ${parsed.status}.`;
      break;
    }

    case "RELAY": {
      ack = await relayToLead(lead, parsed.message, waCreds);
      break;
    }

    case "SNOOZE": {
      ack = `Noted — I'll keep ${leadLabel} on your list and remind you again shortly.`;
      break;
    }

    case "CANCEL": {
      ack = await cancelAppointmentForLead(lead, waCreds);
      break;
    }
  }

  // When the lead was INFERRED rather than quoted, say which one we acted on so a
  // wrong guess is caught immediately instead of days later in the dashboard.
  if (matchedBy === "recent") {
    ack += `\n\n(Applied to your most recent alert — ${leadLabel}. Quote a different alert to target another lead.)`;
  }

  // Send ack to owner (free-form — owner just messaged us, 24 h window is open)
  await sendWAText(ownerPhone, ack, waCreds);
  logger.info({ leadId, ownerPhone, ack }, "Owner command executed + ack sent");
}
