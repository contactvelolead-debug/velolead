/**
 * B4 / B5 — the owner stays in control from WhatsApp, and the AI can only book
 * time the owner already authorised.
 *
 * parseCommand and buildOfferMessage are imported and CALLED. buildConfirmationMessage
 * lives in confirmAppointment.ts, which imports @/queue/boss and would start a
 * connection pool on import, so the fixed-copy claim is asserted against that
 * module's source instead — marked ORDERING/SOURCE where that applies.
 */
import { normalizePhone } from "../src/core/leads/normalizePhone";
import { phoneVariants } from "../src/core/leads/findLead";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { parseCommand } from "@/core/pipeline/processOwnerCommand";
import { buildOfferMessage } from "@/core/pipeline/proposeAppointment";
import { isStopMessage } from "@/core/leads/optOut";
import { generateSlots, formatSlotLabel } from "@/core/booking/generateSlots";
import { resolveBookingConfig } from "@/core/org/bookingConfig";
import { resolveNudgeConfig, isQuietHour, nextAllowedSendTime } from "@/core/org/nudgeConfig";
import { bookingTemplatesApproved } from "@/messaging/whatsapp/waCreds";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

// ── B4: the five owner commands ─────────────────────────────────────────────

test("B4: won / lost / called / snooze / cancel each parse to the right action", () => {
  const cases: Array<[string, string, string | undefined]> = [
    ["won",              "STATUS", "CONVERTED"],
    ["win",              "STATUS", "CONVERTED"],
    ["converted",        "STATUS", "CONVERTED"],
    ["lost",             "STATUS", "DISQUALIFIED"],
    ["junk",             "STATUS", "DISQUALIFIED"],
    ["not interested",   "STATUS", "DISQUALIFIED"],
    ["called",           "STATUS", "QUALIFIED"],
    ["spoke",            "STATUS", "QUALIFIED"],
    ["snooze",           "SNOOZE", undefined],
    ["later",            "SNOOZE", undefined],
    ["cancel",           "CANCEL", undefined],
    ["reschedule",       "CANCEL", undefined],
  ];
  for (const [text, kind, status] of cases) {
    const p = parseCommand(text);
    assert.equal(p.kind, kind, `"${text}" → ${kind}`);
    if (status) assert.equal((p as { status: string }).status, status, `"${text}" → ${status}`);
  }
});

test("B4: ordinary Hinglish conversation is RELAYED to the lead, not swallowed", () => {
  // The exact sentence from the brief, plus the other openers that used to be
  // eaten by unanchored prefixes.
  for (const text of [
    "wo bhai kal aa jao",
    "would you like a visit?",
    "dealer se baat karo",
    "sale price kya hai",
    "closed area chahiye kya",
    "call me when you are free to discuss the site",
  ]) {
    assert.equal(parseCommand(text).kind, "RELAY", `"${text}" must reach the customer`);
  }
});

test("B4 [source]: a STATUS write is scoped to the org, and RELAY actually sends", () => {
  const s = src("../src/core/pipeline/processOwnerCommand.ts");
  assert.match(s, /db\.lead\.updateMany\([\s\S]{0,80}?where: \{ id: leadId, orgId: lead\.orgId \}/,
    "a status change can never touch another tenant's lead");
  assert.match(s, /case "RELAY":[\s\S]{0,120}?relayToLead\(lead, parsed\.message, waCreds\)/,
    "RELAY forwards the owner's exact words to the lead");
  assert.match(s, /matchedBy === "recent"[\s\S]{0,200}?Applied to your most recent alert/,
    "an inferred target is stated in the ack, so a wrong guess is caught immediately");
});

// ── B4: STOP and the opt-out list ───────────────────────────────────────────

test("B4: STOP is recognised in English and Hinglish", () => {
  for (const t of ["STOP", "stop", "unsubscribe", "unsub", "opt out", "opt-out", "block",
                   "remove me", "dont message", "don't message",
                   "band karo", "band kro", "mat bhejo", "mat bhejna"]) {
    assert.equal(isStopMessage(t), true, `"${t}" must opt the lead out`);
  }

  // Was a KNOWN GAP (NOTED_NOT_FIXED.md #1), now fixed: the pattern covered the
  // contracted "don't message" but not the spelled-out "do not message", so a
  // lead who typed it in full kept receiving follow-ups. Both forms, across the
  // verbs people actually use, must opt the lead out.
  for (const t of ["do not message", "do not message me", "do not contact me",
                   "do not call me", "dont contact me", "don't call me",
                   "please stop", "pls stop sending", "kripya band karo"]) {
    assert.equal(isStopMessage(t), true, `"${t}" must opt the lead out`);
  }

  // An ordinary message must not be mistaken for a STOP.
  for (const t of ["stopping by tomorrow?", "kal aa raha hoon", "price?"]) {
    assert.equal(isStopMessage(t), false, `"${t}" is not an opt-out`);
  }
});

test("a STOP said the Hinglish or Hindi way round is honoured", () => {
  for (const t of ["message mat karo", "Message mat karo", "please message mat bhejo", "mujhe message mat karo",
                   "messages band karo", "msg mat bhejo", "koi message mat bhejo", "whatsapp mat karo",
                   "disturb mat karo", "pareshan mat karo", "message nahi karna", "ab mat bhejo",
                   "मैसेज मत करो", "कृपया मैसेज मत भेजो", "मत भेजो", "बंद करो"]) {
    assert.equal(isStopMessage(t), true, `"${t}" must opt the lead out`);
  }
});

test("a buyer who is only saying 'not now', or picking a channel, is never opted out", () => {
  // An opt-out is permanent and silent, so each of these would lose a live lead.
  for (const t of ["stop by tomorrow at office?", "stop at my office tomorrow", "nahi karna abhi",
                   "abhi nahi karna hai", "call mat karo, yahin batao", "nahi", "message karo mujhe",
                   "contact karna hai", "मुझे फ्लैट चाहिए", "अभी नहीं करना"]) {
    assert.equal(isStopMessage(t), false, `"${t}" is not an opt-out`);
  }
});

test("the owner's 'ok' is said to Velolead, and never reaches the customer", () => {
  for (const t of ["ok", "OK", "okay", "k", "kk", "ok.", "ok!", "thanks", "thank you", "thx", "hi", "hello",
                   "hmm", "acha", "accha", "theek", "theek hai", "thik hai", "noted", "got it", "done",
                   "?", "...", "👍", "👍🏽", "🙏", "❤️"]) {
    assert.equal(parseCommand(t).kind, "ACK", `"${t}" must not be relayed`);
  }
});

test("a real short answer to a customer still goes through", () => {
  for (const t of ["yes", "no", "haan", "nahi", "Sunday 11am", "ok kal aa jao", "thanks for your time",
                   "hi Rahul, kal free ho?", "5000", "🙏 kal milte hain"]) {
    assert.deepEqual(parseCommand(t), { kind: "RELAY", message: t }, `"${t}" must be relayed`);
  }
});

test("the owner can send one of those words on purpose", () => {
  assert.deepEqual(parseCommand("send: ok"), { kind: "RELAY", message: "ok" });
  assert.deepEqual(parseCommand("Send: 👍"), { kind: "RELAY", message: "👍" });
  assert.deepEqual(parseCommand("send: won"), { kind: "RELAY", message: "won" });
});

test("B4: 'cancel' and 'block' opt out only as the WHOLE message", () => {
  // Bare, they are the standard opt-out words and must still work.
  for (const t of ["cancel", "CANCEL", "block", "block me", "block us", "cancel."]) {
    assert.equal(isStopMessage(t), true, `"${t}" alone must opt the lead out`);
  }

  // Inside a sentence they are ordinary sales vocabulary. Matching them as a
  // prefix suppressed a live lead permanently and told nobody: "block 5" is how
  // an Indian property buyer describes what they want, and "cancel my
  // appointment" is a booking action this product itself offers.
  for (const t of ["cancel my appointment", "cancel the site visit", "cancel kar do visit",
                   "block 5 mein flat hai", "block C mein 3bhk chahiye",
                   "blocked my calendar for saturday"]) {
    assert.equal(isStopMessage(t), false, `"${t}" is a real lead, not an opt-out`);
  }
});

test("B4 [source]: the opt-out is per-org and checked before every lead-facing send", () => {
  const optOut = src("../src/core/leads/optOut.ts");
  assert.match(optOut, /orgId_phone: \{ orgId, phone \}/, "suppression is scoped to one org's number");

  // Every path that can message a LEAD must consult it first.
  const sendPaths: Array<[string, string]> = [
    ["../src/core/pipeline/handleNewLead.ts",           "first contact"],
    ["../src/core/pipeline/sendFollowUp.ts",            "follow-up reminder"],
    ["../src/core/pipeline/qualifyLead.ts",             "AI conversational reply"],
    ["../src/core/pipeline/proposeAppointment.ts",      "slot offer"],
    ["../src/core/pipeline/sendAppointmentReminder.ts", "appointment reminder"],
    ["../src/app/(dashboard)/leads/[leadId]/actions.ts", "owner's manual message"],
    ["../src/core/pipeline/processOwnerCommand.ts",     "owner relay and appointment cancel"],
    ["../src/core/pipeline/confirmAppointment.ts",      "booking confirmation and re-offer"],
  ];
  for (const [file, what] of sendPaths) {
    assert.match(src(file), /isOptedOut\(/, `${what} must check the opt-out list`);
  }
});

// ── B4: nudges ──────────────────────────────────────────────────────────────

test("B4: nudge cadence and attempt budget are per-org and clamped to sane bounds", () => {
  const d = resolveNudgeConfig(null);
  assert.equal(d.enabled, true);
  assert.ok(d.intervalMinutes >= 5, "a floor stops an org hammering its own number into a ban");
  assert.ok(d.maxAttempts >= 1 && d.maxAttempts <= 50);

  // Garbage never throws and never produces an abusive cadence.
  const wild = resolveNudgeConfig({ nudge: { intervalMinutes: 0, maxAttempts: 9999 } });
  assert.ok(wild.intervalMinutes >= 5);
  assert.ok(wild.maxAttempts <= 50);
});

test("B4: quiet hours hold a reminder and resume when the window opens", () => {
  const quiet = { start: 21, end: 9 };
  // 02:00 IST = 20:30 UTC the previous day.
  const night = new Date("2026-09-05T20:30:00.000Z");
  assert.equal(isQuietHour(night, quiet), true, "2am IST is inside the quiet window");

  const resume = nextAllowedSendTime(night, quiet);
  assert.ok(resume.getTime() > night.getTime(), "the reminder is held, not dropped");
  assert.equal(isQuietHour(resume, quiet), false, "and resumes outside the window");

  // Midday is never quiet.
  assert.equal(isQuietHour(new Date("2026-09-06T07:00:00.000Z"), quiet), false);
});

test("B4 [source]: quiet hours do NOT consume an attempt, so an overnight lead keeps its budget", () => {
  const s = src("../src/core/pipeline/nudgeOwner.ts");
  assert.match(s, /isQuietHour\(now, cfg\.quietHours\)[\s\S]{0,400}?\{ leadId, attempt \}/,
    "the held reminder is re-queued with the SAME attempt number");
  assert.match(s, /attempt not consumed/i);
});

test("B4 [source]: a booked appointment pauses nudges, and handling the lead stops them", () => {
  const s = src("../src/core/pipeline/nudgeOwner.ts");
  assert.match(s, /status: "CONFIRMED", scheduledFor: \{ gt: new Date\(\) \}/,
    "an upcoming booked time pauses the chain");
  assert.match(s, /HANDLED_STATUSES\.has\(lead\.status\)/, "won/lost/called stops it outright");
  assert.match(s, /HANDLED_STATUSES = new Set\(\["QUALIFIED", "CONVERTED", "DISQUALIFIED"\]\)/);
});

test("B4 [source]: a nudge that cannot be delivered records a FAILED event, not silence", () => {
  // This ENDS the chain on a HOT lead, so it must leave a trace on the lead.
  const s = src("../src/core/pipeline/nudgeOwner.ts");
  assert.match(s, /!ownerPhone \|\| !hasWhatsApp\(waCreds\)[\s\S]{0,600}?type: "FAILED"/,
    "an undeliverable nudge writes FAILED on the lead");
  assert.match(s, /step:\s*"owner_nudge"/);
  assert.match(s, /reason: ownerPhone\s*\?\s*"no_whatsapp_credentials"[\s\S]{0,300}?"owner_number_is_business_number"[\s\S]{0,200}?"no_owner_number"/,
    "and says which it was — including an owner number that is the business number");
});

// ── B5: the AI books only owner-authorised time ─────────────────────────────

test("B5: every offered slot comes from the owner's configured availability", () => {
  const cfg = resolveBookingConfig({
    booking: {
      enabled: true,
      availability: [{ day: 0, start: "19:00", end: "20:30" }], // Sunday evening only
      slotMinutes: 30, durationMins: 30, minNoticeMinutes: 0, horizonDays: 7, offerCount: 4,
    },
  });
  // Sunday 6 Sep 2026, 06:00 IST.
  const now = new Date("2026-09-06T00:30:00.000Z");
  const { slots, reason } = generateSlots(cfg, now);

  assert.equal(reason, "ok");
  assert.ok(slots.length > 0);
  for (const s of slots) {
    const label = formatSlotLabel(s, now);
    assert.match(label, /(7:00 PM|7:30 PM|8:00 PM)/, `${label} must fall inside 19:00–20:30`);
  }
});

test("B5: booking OFF, or configured with no windows, offers nothing at all", () => {
  assert.deepEqual(generateSlots(resolveBookingConfig(null), new Date()).reason, "disabled");
  assert.deepEqual(
    generateSlots(resolveBookingConfig({ booking: { enabled: true, availability: [] } }), new Date()).reason,
    "disabled",
    "enabled with no windows collapses to disabled — never an invented time",
  );
});

test("B5: the offer message is built from those slots, numbered, with no free text from a model", () => {
  const labels = ["aaj 7:00 PM", "aaj 7:30 PM", "kal 7:00 PM"];
  const msg = buildOfferMessage("Rahul", labels, "HINGLISH");

  for (let i = 0; i < labels.length; i++) {
    assert.match(msg, new RegExp(`${i + 1}\\. ${labels[i]}`), "each option is numbered for an unambiguous reply");
  }
  assert.match(msg, /number reply kar dijiye/i);
  // Junk names never reach the customer.
  assert.equal(buildOfferMessage("....", labels, "EN").includes("...."), false);
});

test("B5 [source]: the confirmation is FIXED copy, never model-generated", () => {
  const s = src("../src/core/pipeline/confirmAppointment.ts");
  // buildConfirmationMessage takes a name, a slot LABEL and a language — there is
  // no model in its signature, and none is called in the confirm path.
  assert.match(s, /export function buildConfirmationMessage\(\s*leadName: string \| null,\s*label:\s*string,\s*language: OrgLanguage,\s*\)/);
  assert.equal(/generateConversationReply|callClaude/.test(s), false,
    "no LLM may write the message that creates an obligation");
  assert.match(s, /Moffatt v\. Air Canada/, "and the reason is recorded in the file");
});

test("B5 [source]: two leads picking the same slot are serialised and re-counted under a lock", () => {
  const s = src("../src/core/pipeline/confirmAppointment.ts");
  assert.match(s, /pg_try_advisory_xact_lock\(\$\{BOOKING_LOCK_NAMESPACE\}::int, \$\{lockKey\}::int\)/,
    "the confirm takes a per-slot advisory lock");
  assert.match(s, /if \(!rows\[0\]\?\.locked\) return "full"/,
    "a contended slot is treated as full — the safe read");
  assert.match(s, /countSlotHolders\([\s\S]{0,120}?tx\)/,
    "capacity is RE-COUNTED inside the lock, on the same connection");
  assert.match(s, /if \(holders >= cfg\.maxPerSlot\) return "full"/);
  assert.match(s, /if \(dayCount >= cfg\.maxPerDay\) return "full"/);
});

test("B5: maxPerSlot rolls the next lead forward rather than double-booking", () => {
  const cfg = resolveBookingConfig({
    booking: {
      enabled: true, availability: [{ day: 0, start: "19:00", end: "21:00" }],
      slotMinutes: 30, durationMins: 30, maxPerSlot: 1, minNoticeMinutes: 0, horizonDays: 1, offerCount: 3,
    },
  });
  const now = new Date("2026-09-06T00:30:00.000Z");
  const all = generateSlots(cfg, now).slots;
  const first = all[0];

  // With the first slot already at capacity it must not be offered again.
  const used = { perSlot: new Map([[first.toISOString(), 1]]), perDay: new Map<number, number>() };
  const after = generateSlots(cfg, now, used).slots;
  assert.equal(
    after.some((s) => s.getTime() === first.getTime()), false,
    "a full slot is never offered to a second lead",
  );
  assert.ok(after.length > 0, "and the next one forward is offered instead");
});

test("B5: reminders go quiet when their template is unapproved — booking still works", () => {
  const pendingBooking = {
    phoneNumberId: "p", accessToken: "t", provider: "gupshup",
    providerConfig: { appName: "a", sourceNumber: "9", bookingTemplateStatus: "pending" },
  };
  assert.equal(bookingTemplatesApproved(pendingBooking), false, "reminders stay dormant");

  // A non-Gupshup org, or one we never provisioned, is assumed to own its
  // templates — an unapproved booking template must never gate the core pipeline.
  assert.equal(bookingTemplatesApproved({ phoneNumberId: "p", accessToken: "t" }), true);
  assert.equal(bookingTemplatesApproved(null), true);

  const s = src("../src/core/pipeline/sendAppointmentReminder.ts");
  assert.match(s, /template not approved yet — skipping \(booking itself is unaffected\)/,
    "the skip is logged and returns cleanly, never throws");
});

// ── STOP holds whatever format the number was saved in ─────────────────────

const rootSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

test("a lead's stored phone matches an opt-out saved in the old digits-only form", () => {
  assert.ok(phoneVariants("+919813251337").includes("919813251337"));
});

test("an opt-out from the digits a provider sends is saved in the lead's own format", () => {
  assert.equal(normalizePhone("919813251337"), "+919813251337");
});

test("every format of one number checks the same stored opt-out", () => {
  for (const form of ["+919813251337", "919813251337", "9813251337"]) {
    assert.ok(phoneVariants(form).includes("+919813251337"), form);
  }
});

test("[source] isOptedOut looks up every form, still inside one org", () => {
  const s = rootSrc("src/core/leads/optOut.ts");
  assert.match(s, /where:\s+\{ orgId, phone: \{ in: variants \} \}/);
  assert.match(s, /const phone = normalizePhone\(rawPhone\) \?\? rawPhone;/);
});

test("[source] the relay checks the opt-out list before it sends", () => {
  const s = rootSrc("src/core/pipeline/processOwnerCommand.ts");
  const start = s.indexOf("async function relayToLead");
  const guard = s.indexOf("isOptedOut(lead.orgId, lead.phone)", start);
  const send  = s.indexOf("sendWAText(waPhone, message", start);
  assert.ok(start !== -1 && guard !== -1 && send !== -1);
  assert.ok(guard < send, "the opt-out check must come before the send");
});

test("[source] a cancelled appointment does not message an opted-out lead", () => {
  const s = rootSrc("src/core/pipeline/processOwnerCommand.ts");
  assert.match(s, /appt\.scheduledFor && !\(await isOptedOut\(lead\.orgId, lead\.phone\)\)/);
});

test("[source] booking confirmation and re-offer both check the opt-out list first", () => {
  const s = rootSrc("src/core/pipeline/confirmAppointment.ts");
  assert.match(s, /if \(lead\.phone && !\(await isOptedOut\(lead\.orgId, lead\.phone\)\)\) \{\n\s+const waPhone[^\n]+\n\s+const waId = await sendWAText\(waPhone, body/);
  const reoffer = s.indexOf("sendWAText(waPhone, buildSlotGoneMessage(labels");
  const guard   = s.lastIndexOf("isOptedOut(lead.orgId, lead.phone)", reoffer);
  assert.ok(guard !== -1 && reoffer - guard < 300, "the re-offer must be guarded");
});
