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
 * A status command must be THREE WORDS OR FEWER. Owners answer an alert with
 * "won", "not interested", "spoke to him"; a sentence is a message meant for the
 * customer. Without that rule "wo bhai kal aa jao" was read as "won".
 *
 * ACKNOWLEDGEMENT — "ok", "thanks", "👍", "?" and the like are said to Velolead, not
 * to the customer. Nothing is sent, the AI keeps going, and the owner is told how to
 * send it if they did mean it: "send: ok".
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
import { isOptedOut } from "@/core/leads/optOut";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import {
  markHumanTakeover,
  resumeAi,
  findPausedLeadForOwner,
  recordTakeoverNotice,
} from "@/core/leads/humanTakeover";
import type { WhatsAppSendCreds } from "@/messaging/whatsapp/waCreds";
import { formatSlotLabel, formatSlotLabelEn } from "@/core/booking/generateSlots";
import { logger } from "@/lib/logger";
import type { ProcessOwnerCmdPayload } from "@/queue/jobs";

// ── Command parsing ───────────────────────────────────────────────────────────

type ParsedCommand =
  | { kind: "STATUS";  status: LeadStatus }
  | { kind: "RELAY";   message: string }
  | { kind: "SNOOZE" }
  | { kind: "CANCEL" }
  | { kind: "RESUME_AI" }
  | { kind: "ACK" };

// Only words that answer US. A relayed "ok" reached the customer looking like a reply
// and paused the AI on them too. "yes", "no" and "haan" stay relays: those can be real
// answers to a customer's question.
const OWNER_ACK_RE =
  /^(ok(ay|ey)?|k+|thanks?( you)?|thx|tnx|ty|shukriya|dhanya?vaa?d|hi+|hello|hey|hm+|ac+h+a+|th?(ee|i)k( hai)?|noted|got it|done)$/;
// Nothing but punctuation or emoji, such as "?" or "👍🏽".
// Built from a string because this tsconfig's target rejects the literal u flag.
const ONLY_SYMBOLS_RE = new RegExp("^[\\p{P}\\p{S}\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\u200d\\ufe0f\\s]*$", "u");
// The way to send one of those words on purpose.
const EXPLICIT_SEND_RE = /^send\s*:\s*([\s\S]+)$/i;

/**
 * A status reply is short: "won", "lost", "called", "not interested",
 * "spoke to him". Anything longer is the owner writing to the customer.
 * Three words is the ceiling because "spoke to him" and "call done please" are
 * real, and every false positive we have seen was four words or more.
 */
function isTerse(text: string): boolean {
  return text.split(/\s+/).filter(Boolean).length <= 3;
}

/** Exported for tests — the grammar is a safety surface, not an implementation detail. */
export function parseCommand(raw: string): ParsedCommand {
  const t = raw.trim().toLowerCase();

  const explicit = raw.trim().match(EXPLICIT_SEND_RE);
  if (explicit) return { kind: "RELAY", message: explicit[1].trim() };

  // Checked FIRST: "cancel" must never fall through to RELAY, which would forward
  // the word "cancel" to the customer as if the owner had typed them a message.
  // This is the owner's escape hatch from an appointment the AI booked, so it has
  // to work on the first try (safety invariant #4).
  if (/^(cancel|cancell|reschedul|postpone|can'?t make|nahi ho payega)/.test(t))
    return { kind: "CANCEL" };

  // ── Status commands ────────────────────────────────────────────────────────
  // These used to be bare prefix matches, and `won?` — "wo" with an optional n —
  // matched the single most common word in Hinglish. "wo bhai kal aa jao" and
  // "would you like a visit?" were both read as the owner declaring the deal WON:
  // the message was never relayed to the customer even though the owner believed
  // it had been, and the lead was marked CONVERTED, quietly corrupting the one
  // number an agency shows its client. `deal` swallowed "dealer se baat karo",
  // `sale` swallowed "sale price kya hai", `lose` swallowed "loser".
  //
  // Two guards, because either alone still lets real messages through:
  //   • \b after the keyword  — "deal" no longer matches "dealer"
  //   • isTerse()             — a status reply is a word or three ("won", "not
  //     interested", "spoke to him"). A sentence is a message for the customer,
  //     so anything longer is relayed no matter what it starts with.
  //
  // CANCEL above is deliberately NOT terse-gated: missing a cancel is worse than
  // a false one — it both leaves a booked appointment standing and forwards the
  // word "cancel" to the customer — and its keywords are not ordinary openers.
  // ── Hand a paused lead back to the AI (humanTakeover.ts) ───────────────────
  // Terse-gated like every status word, and anchored to the WHOLE reply: "ai on"
  // is a command, "ai on site kal milte hain" is a message for the customer.
  if (isTerse(t) && /^(ai (on|chalu|chalao|continue|start|wapas|back)|resume( ai)?|bot (on|chalu)|let ai continue)[.!]?$/.test(t))
    return { kind: "RESUME_AI" };

  if (isTerse(t) && /^(won|win|converted?|sale|deal|closed|booked)\b/.test(t))
    return { kind: "STATUS", status: "CONVERTED" };

  if (isTerse(t) && /^(lost|lose|junk|spam|fake|not interested|no interest|reject(ed)?|disqualif)\b/.test(t))
    return { kind: "STATUS", status: "DISQUALIFIED" };

  if (isTerse(t) && /^(call(ed)?( done)?|spoke|contacted?|follow.?up( done)?)\b/.test(t))
    return { kind: "STATUS", status: "QUALIFIED" };

  if (isTerse(t) && /^(skip|snooze|later|not now|remind)\b/.test(t))
    return { kind: "SNOOZE" };

  if (ONLY_SYMBOLS_RE.test(t) || OWNER_ACK_RE.test(t.replace(/[.!\s]+$/, "")))
    return { kind: "ACK" };

  return { kind: "RELAY", message: raw.trim() };
}

// ── Relay to lead ─────────────────────────────────────────────────────────────

async function relayToLead(
  lead: { id: string; orgId: string; name: string | null; phone: string | null },
  message: string,
  waCreds: WhatsAppSendCreds | null,
): Promise<{ ack: string; pausedNow: boolean }> {
  if (!lead.phone) return { ack: "Lead has no phone number — relay skipped.", pausedNow: false };

  // The owner typed this, but it still reaches someone who asked us to stop, and
  // their Report button costs the owner's number exactly the same.
  if (await isOptedOut(lead.orgId, lead.phone)) {
    return {
      ack: `🚫 Not sent. ${lead.name ?? "This lead"} replied STOP, so we can't message them on WhatsApp. Please call: ${lead.phone}`,
      pausedNow: false,
    };
  }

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
    // The owner is now talking to this lead in their own words — pause the AI
    // there (humanTakeover.ts). Delivered already, so a failure here must not
    // turn the owner's ack into an error; it is logged and the ack still goes.
    let pausedNow = false;
    try {
      pausedNow = await markHumanTakeover({ orgId: lead.orgId, leadId: lead.id, via: "owner_relay" });
    } catch (err) {
      logger.error({ leadId: lead.id, err: String(err) }, "relayToLead: could not record human takeover — AI not paused");
    }
    return {
      ack: `✓ Sent to ${lead.name ?? "lead"} via WhatsApp.\n✋ The AI is paused for them while you handle it — reply *ai on* to this message to hand them back.`,
      pausedNow,
    };
  }

  return {
    ack: `Could not deliver — lead's WhatsApp session may have expired (> 24 h since last reply). Open the lead in the dashboard to send a new message.`,
    pausedNow: false,
  };
}

/**
 * "ai on" — hand a paused lead back to the AI from WhatsApp, so the owner never
 * has to open the dashboard for it. Targets the lead whose pause notice they
 * quoted, else their most recently paused lead (findPausedLeadForOwner). If the
 * customer is already waiting, the AI answers straight away.
 */
async function resumeFromOwner(orgId: string, contextMessageId: string | undefined): Promise<string> {
  const target = await findPausedLeadForOwner(orgId, contextMessageId);
  if (!target) return "No lead is paused right now — the AI is already handling all of them.";

  const who = target.name ?? "this lead";
  await resumeAi({ orgId, leadId: target.id, by: "owner_command" });
  // Loaded here, not at the top: handBack imports the queue, which starts pg-boss
  // on import — and parseCommand in this file is imported by pure unit tests.
  const { afterResume } = await import("@/core/pipeline/handBack");
  const { answering, nudging } = await afterResume(orgId, target.id);
  const reply = answering
    ? `🤖 AI is back on ${who} — it's answering their message now.`
    : `🤖 AI is back on ${who} — it will answer their next message.`;
  // A HOT lead nobody has marked yet: say the reminders are back, so they aren't a surprise.
  return nudging ? `${reply}\nThey're still a hot lead, so I'll keep reminding you to call them.` : reply;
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
  if (lead.phone && appt.status === "CONFIRMED" && appt.scheduledFor && !(await isOptedOut(lead.orgId, lead.phone))) {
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
  contextMessageId,
}: ProcessOwnerCmdPayload): Promise<void> {
  // Ack-to-owner always goes from THIS org's own WhatsApp number (env fallback in
  // dev only). Resolved from orgId so we can reply even with no lead in hand.
  const waCreds = await getOrgWhatsAppCreds(orgId);

  // ── "ai on" — handled before the alert-based lead matching ────────────────
  // It targets PAUSED leads (the quoted pause notice, else the most recently
  // paused one), which the hot-alert matching above us knows nothing about.
  if (parseCommand(command).kind === "RESUME_AI") {
    const reply = await resumeFromOwner(orgId, contextMessageId);
    await sendWAText(ownerPhone, reply, waCreds);
    logger.info({ orgId, command }, "processOwnerCommand: resume-AI handled");
    return;
  }

  // ── No confident target ───────────────────────────────────────────────────
  // Previously an unresolvable command was dropped in silence and the owner had no
  // idea why nothing happened — or worse, it was applied to whichever lead happened
  // to be alerted most recently. Now we say exactly what to do instead.
  if (!leadId) {
    // "ok" with no lead in sight is just the owner being polite. Don't lecture them.
    if (parseCommand(command).kind === "ACK") return;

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
  // Set when this command (a relay) is what paused the AI — the ack then carries
  // the "reply ai on" instruction, so its id is recorded for quote-matching.
  let pausedByThis = false;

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

    case "ACK": {
      ack = `Noted. This was not sent to ${leadLabel}, and the AI is still handling them. To send it to them, reply: send: ${command.trim()}`;
      break;
    }

    case "RELAY": {
      const relayed = await relayToLead(lead, parsed.message, waCreds);
      ack          = relayed.ack;
      pausedByThis = relayed.pausedNow;
      break;
    }

    case "RESUME_AI": {
      // Unreachable — handled before lead matching above. Kept so the switch
      // stays exhaustive over ParsedCommand.
      ack = await resumeFromOwner(orgId, contextMessageId);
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
  const ackId = await sendWAText(ownerPhone, ack, waCreds);
  if (pausedByThis && ackId) {
    // The ack says "reply ai on to this message" — make a quoted reply land on
    // exactly this lead. Best-effort: the unquoted fallback still works.
    await recordTakeoverNotice(lead.orgId, lead.id, ackId).catch((err) =>
      logger.warn({ leadId, err: String(err) }, "could not record the relay ack for quote-matching"),
    );
  }
  logger.info({ leadId, ownerPhone, ack }, "Owner command executed + ack sent");
}
