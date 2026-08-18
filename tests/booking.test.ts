/**
 * Booking config + slot allocation.
 *
 * These are the two modules the Air Canada rule rests on: the AI may only ever
 * offer a time that came out of generateSlots(), and generateSlots() may only
 * ever use windows the OWNER entered. Both are pure, so everything below runs
 * without a database.
 *
 * Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveBookingConfig,
  bookingIntentEnabled,
  DEFAULT_BOOKING,
  parseHhMm,
  formatHhMm,
  type BookingConfig,
} from "../src/core/org/bookingConfig";
import {
  generateSlots,
  expandAvailability,
  istDayIndex,
  istDayOfWeek,
  istMinuteOfDay,
  formatSlotLabel,
  formatSlotLabelEn,
  formatIstTime,
  EMPTY_USAGE,
  type SlotUsage,
} from "../src/core/booking/generateSlots";

// 2026-08-09 is a SUNDAY. 06:00Z = 11:30 IST that day.
const SUNDAY_MORNING = new Date("2026-08-09T06:00:00.000Z");

function cfg(over: Partial<BookingConfig> = {}): BookingConfig {
  return resolveBookingConfig({
    booking: {
      enabled: true,
      availability: [{ day: 0, start: "19:00", end: "20:30" }],
      ...over,
    },
  });
}

function usage(perSlot: Record<string, number> = {}, perDay: Record<number, number> = {}): SlotUsage {
  return {
    perSlot: new Map(Object.entries(perSlot)),
    perDay:  new Map(Object.entries(perDay).map(([k, v]) => [Number(k), v])),
  };
}

// ── bookingConfig ────────────────────────────────────────────────────────────

test("booking is OFF by default — an untouched org behaves exactly as before", () => {
  assert.equal(resolveBookingConfig(null).enabled, false);
  assert.equal(resolveBookingConfig({}).enabled, false);
  assert.deepEqual(resolveBookingConfig(undefined), DEFAULT_BOOKING);
});

test("enabled folds in 'has at least one window' — no silent no-op state", () => {
  // Owner flipped booking on but never entered availability. Callers get one
  // honest boolean instead of each remembering the empty case…
  const c = resolveBookingConfig({ booking: { enabled: true, availability: [] } });
  assert.equal(c.enabled, false);
  // …but the raw INTENT is still readable, so setupStatus can nag them.
  assert.equal(bookingIntentEnabled({ booking: { enabled: true, availability: [] } }), true);
  assert.equal(bookingIntentEnabled({ booking: { enabled: false } }), false);
  assert.equal(bookingIntentEnabled(null), false);
});

test("every numeric field is clamped to its documented range", () => {
  const c = resolveBookingConfig({
    booking: {
      enabled: true,
      availability: [{ day: 2, start: "10:00", end: "18:00" }],
      slotMinutes: 9999, durationMins: 0, maxPerSlot: -4, maxPerDay: 100000,
      minNoticeMinutes: -1, horizonDays: 999, holdMinutes: 0, offerCount: 40,
    },
  });
  assert.equal(c.slotMinutes,      120);
  assert.equal(c.durationMins,      10);
  assert.equal(c.maxPerSlot,         1);
  assert.equal(c.maxPerDay,        100);
  assert.equal(c.minNoticeMinutes,   0);
  assert.equal(c.horizonDays,       30);
  assert.equal(c.holdMinutes,        5);
  assert.equal(c.offerCount,         4);
});

test("garbage input never throws and never invents a window", () => {
  for (const bad of ["", 0, [], "nope", { booking: "yes" }, { booking: { availability: "x" } }]) {
    const c = resolveBookingConfig(bad);
    assert.equal(c.enabled, false);
    assert.deepEqual(c.availability, []);
  }
});

test("a malformed availability window is DROPPED, never repaired", () => {
  const c = resolveBookingConfig({
    booking: {
      enabled: true,
      availability: [
        { day: 1, start: "19:00", end: "20:30" }, // good
        { day: 9, start: "19:00", end: "20:30" }, // day out of range
        { day: 1, start: "20:30", end: "19:00" }, // end before start (no overnight)
        { day: 1, start: "19:00", end: "19:00" }, // zero length
        { day: 1, start: "bad",   end: "20:30" }, // unparseable
        { day: 1, start: "25:00", end: "26:00" }, // impossible hour
      ],
    },
  });
  // Guessing what the owner meant is how an AI promises a time nobody agreed to.
  assert.deepEqual(c.availability, [{ day: 1, start: "19:00", end: "20:30" }]);
});

test("parseHhMm / formatHhMm round-trip", () => {
  assert.equal(parseHhMm("00:00"), 0);
  assert.equal(parseHhMm("19:30"), 19 * 60 + 30);
  assert.equal(parseHhMm("23:59"), 1439);
  assert.equal(parseHhMm("24:00"), null);
  assert.equal(parseHhMm("7:05"), 7 * 60 + 5);
  assert.equal(parseHhMm(42), null);
  assert.equal(formatHhMm(0), "00:00");
  assert.equal(formatHhMm(19 * 60 + 30), "19:30");
});

// ── IST calendar helpers ─────────────────────────────────────────────────────

test("IST helpers agree with a known date (2026-08-09 is a Sunday)", () => {
  assert.equal(istDayOfWeek(istDayIndex(SUNDAY_MORNING)), 0);
  assert.equal(istMinuteOfDay(SUNDAY_MORNING), 11 * 60 + 30); // 06:00Z → 11:30 IST
});

test("an instant just before IST midnight belongs to the earlier IST day", () => {
  // 18:29Z = 23:59 IST on the 9th; 18:30Z = 00:00 IST on the 10th.
  const before = new Date("2026-08-09T18:29:00.000Z");
  const after  = new Date("2026-08-09T18:30:00.000Z");
  assert.equal(istDayIndex(after) - istDayIndex(before), 1);
  assert.equal(istMinuteOfDay(after), 0);
});

// ── generateSlots ────────────────────────────────────────────────────────────

test("expands a window into slots that FIT the appointment duration", () => {
  // 19:00-20:30 at 30-min granularity, 30-min appointments → 19:00, 19:30, 20:00.
  // 20:30 is excluded: a 30-min visit would run past the window.
  const slots = expandAvailability(cfg({ horizonDays: 1 }), SUNDAY_MORNING);
  assert.deepEqual(slots.map((s) => formatIstTime(s)), ["7:00 PM", "7:30 PM", "8:00 PM"]);
});

test("a duration longer than the window produces NOTHING, rather than over-running it", () => {
  const c = cfg({ horizonDays: 1, durationMins: 120 }); // 2h into a 1.5h window
  assert.deepEqual(expandAvailability(c, SUNDAY_MORNING), []);
  assert.equal(generateSlots(c, SUNDAY_MORNING).reason, "no_availability");
});

test("booking disabled → no slots, and the reason says so", () => {
  const c = resolveBookingConfig({ booking: { enabled: false, availability: [{ day: 0, start: "19:00", end: "20:30" }] } });
  assert.deepEqual(generateSlots(c, SUNDAY_MORNING), { slots: [], reason: "disabled" });
});

test("minimum notice removes slots that are too soon", () => {
  // 13:15Z = 18:45 IST. With 60 min notice the earliest offerable time is 19:45
  // IST, so 7:00 PM and 7:30 PM are both too soon and only 8:00 PM survives.
  const now = new Date("2026-08-09T13:15:00.000Z");
  const r = generateSlots(cfg({ horizonDays: 1 }), now);
  assert.deepEqual(r.slots.map((s) => formatIstTime(s)), ["8:00 PM"]);

  // Zero notice on the same clock keeps 7:00 PM, which is still in the future.
  const eager = generateSlots(cfg({ horizonDays: 1, minNoticeMinutes: 0 }), now);
  assert.deepEqual(eager.slots.map((s) => formatIstTime(s)), ["7:00 PM", "7:30 PM", "8:00 PM"]);

  // Once the whole window has passed, the day yields nothing at all.
  const late = generateSlots(cfg({ horizonDays: 1 }), new Date("2026-08-09T15:00:00.000Z"));
  assert.deepEqual(late, { slots: [], reason: "fully_booked" });
});

test("maxPerSlot rolls the NEXT lead forward — this is the load-aware behaviour", () => {
  const c = cfg({ horizonDays: 1, maxPerSlot: 5 });
  const seven = expandAvailability(c, SUNDAY_MORNING)[0];

  // Leads 1-5 all fit 7:00 PM.
  assert.equal(formatIstTime(generateSlots(c, SUNDAY_MORNING, usage({ [seven.toISOString()]: 4 })).slots[0]), "7:00 PM");
  // Lead 6 rolls to 7:30 PM — automatically, with no scheduling heuristic.
  assert.equal(formatIstTime(generateSlots(c, SUNDAY_MORNING, usage({ [seven.toISOString()]: 5 })).slots[0]), "7:30 PM");
});

test("maxPerDay skips a full day entirely", () => {
  const c   = cfg({ horizonDays: 1, maxPerDay: 3 });
  const day = istDayIndex(SUNDAY_MORNING);
  const r   = generateSlots(c, SUNDAY_MORNING, usage({}, { [day]: 3 }));
  assert.deepEqual(r, { slots: [], reason: "fully_booked" });
});

test("a full day rolls to the next matching day inside the horizon", () => {
  // Sunday AND Monday windows, Sunday full → Monday is offered.
  const c = resolveBookingConfig({
    booking: {
      enabled: true, horizonDays: 7,
      availability: [
        { day: 0, start: "19:00", end: "20:00" },
        { day: 1, start: "11:00", end: "12:00" },
      ],
    },
  });
  const sunday = istDayIndex(SUNDAY_MORNING);
  const r = generateSlots(c, SUNDAY_MORNING, usage({}, { [sunday]: 10 }));
  assert.equal(r.reason, "ok");
  assert.equal(istDayIndex(r.slots[0]) - sunday, 1);          // it's Monday
  assert.equal(formatIstTime(r.slots[0]), "11:00 AM");
});

test("never returns more than offerCount options", () => {
  const c = cfg({ horizonDays: 7, offerCount: 2 });
  assert.equal(generateSlots(c, SUNDAY_MORNING).slots.length, 2);
});

test("a lead's preference RANKS slots but never filters them away", () => {
  const c = cfg({ horizonDays: 1, offerCount: 3 });

  const plain = generateSlots(c, SUNDAY_MORNING).slots.map((s) => formatIstTime(s));
  assert.deepEqual(plain, ["7:00 PM", "7:30 PM", "8:00 PM"]);

  // "call me after 8" → 8:00 PM first, but the others are still offered.
  const hinted = generateSlots(c, SUNDAY_MORNING, EMPTY_USAGE, { afterMinute: 20 * 60 }).slots;
  assert.equal(formatIstTime(hinted[0]), "8:00 PM");
  assert.equal(hinted.length, 3, "non-matching slots must still be offered, never dropped");
});

test("a day preference ranks that day first", () => {
  const c = resolveBookingConfig({
    booking: {
      enabled: true, horizonDays: 7, offerCount: 3,
      availability: [
        { day: 0, start: "19:00", end: "20:00" },
        { day: 1, start: "11:00", end: "12:00" },
      ],
    },
  });
  const today = istDayIndex(SUNDAY_MORNING);
  // "kal" (tomorrow)
  const r = generateSlots(c, SUNDAY_MORNING, EMPTY_USAGE, { dayOffset: 1 });
  assert.equal(istDayIndex(r.slots[0]) - today, 1);
});

// ── Display ──────────────────────────────────────────────────────────────────

test("slot labels read naturally in Hinglish and English", () => {
  const todaySlot    = new Date("2026-08-09T13:30:00.000Z"); // 7:00 PM IST, same day
  const tomorrowSlot = new Date("2026-08-10T13:30:00.000Z");
  const laterSlot    = new Date("2026-08-13T13:30:00.000Z"); // Thursday

  assert.equal(formatSlotLabel(todaySlot,    SUNDAY_MORNING), "aaj 7:00 PM");
  assert.equal(formatSlotLabel(tomorrowSlot, SUNDAY_MORNING), "kal 7:00 PM");
  assert.equal(formatSlotLabel(laterSlot,    SUNDAY_MORNING), "Thu 7:00 PM");

  assert.equal(formatSlotLabelEn(todaySlot,    SUNDAY_MORNING), "today 7:00 PM");
  assert.equal(formatSlotLabelEn(tomorrowSlot, SUNDAY_MORNING), "tomorrow 7:00 PM");
});

test("midnight and noon format without a 0:00 or 12 PM/AM mix-up", () => {
  assert.equal(formatIstTime(new Date("2026-08-09T18:30:00.000Z")), "12:00 AM"); // IST midnight
  assert.equal(formatIstTime(new Date("2026-08-09T06:30:00.000Z")), "12:00 PM"); // IST noon
});

// ── Slot choice parsing ──────────────────────────────────────────────────────
// The failure direction is INVERTED versus the inbound screener: a false
// positive books a real customer into a time they never agreed to, which the
// business must then honour. So every ambiguous or broken path must yield
// "no pick" and let the conversation continue normally.

test("a bare number is matched deterministically — no LLM, no hallucinated index", async () => {
  const { parseDirectPick } = await import("../src/ai/slotChoiceParser");

  assert.equal(parseDirectPick("2", 3), 1);          // 1-based in, 0-based out
  assert.equal(parseDirectPick(" 3 ", 3), 2);
  assert.equal(parseDirectPick("1.", 3), 0);
  assert.equal(parseDirectPick("*2*", 3), 1);
  assert.equal(parseDirectPick("option 2", 3), 1);
  assert.equal(parseDirectPick("2️⃣", 3), 1);
});

test("a number outside the offered range is NOT a pick", async () => {
  const { parseDirectPick } = await import("../src/ai/slotChoiceParser");

  // Offering 3 options and being told "4" means we misunderstood — never guess.
  assert.equal(parseDirectPick("4", 3), null);
  assert.equal(parseDirectPick("0", 3), null);
  assert.equal(parseDirectPick("-1", 3), null);
});

test("agreement without a choice is NOT a pick", async () => {
  const { parseDirectPick } = await import("../src/ai/slotChoiceParser");

  // "haan" doesn't say WHICH slot — booking on it would be a guess.
  for (const t of ["haan", "ok", "yes", "theek hai", "", "   "]) {
    assert.equal(parseDirectPick(t, 3), null);
  }
});

test("free text falls through to the model rather than being pattern-matched", async () => {
  const { parseDirectPick } = await import("../src/ai/slotChoiceParser");

  // A phone number is not option 9876543210, and "7pm" is a time, not an index.
  assert.equal(parseDirectPick("9876543210", 3), null);
  assert.equal(parseDirectPick("7pm", 3), null);
  assert.equal(parseDirectPick("kal 11 baje", 3), null);
});

test("no offered slots, or an empty reply, is always no-pick without calling the LLM", async () => {
  const { parseSlotChoice } = await import("../src/ai/slotChoiceParser");

  // Both return before any network call, so this runs without an API key.
  assert.deepEqual(await parseSlotChoice("", ["aaj 7:00 PM"]), { index: null, via: "none" });
  assert.deepEqual(await parseSlotChoice("2", []),             { index: null, via: "none" });
});

// ── Billing month boundary ───────────────────────────────────────────────────
// The monthly lead cap is what pauses a customer's outreach. Rolling it on a UTC
// boundary meant the month changed at 05:30 IST, so an org that hit its cap on
// the 31st stayed blocked for the first five and a half hours of a month it had
// already paid for. Every customer is an Indian business; the boundary is IST.

test("the billing month starts at IST midnight, not UTC midnight", async () => {
  const { startOfBillingMonth } = await import("../src/core/billing/usage");

  // 1 Aug 2026, 00:30 IST = 31 Jul 2026, 19:00 UTC. Under a UTC boundary this
  // instant still counts as JULY — the bug. It must resolve to 1 August.
  const justAfterIstMidnight = new Date("2026-07-31T19:00:00.000Z");
  assert.equal(
    startOfBillingMonth(justAfterIstMidnight).toISOString(),
    "2026-07-31T18:30:00.000Z", // = 1 Aug 00:00 IST
  );

  // 31 Jul 2026, 23:00 IST = 31 Jul 17:30 UTC — still July.
  const lateOnTheLastDay = new Date("2026-07-31T17:30:00.000Z");
  assert.equal(
    startOfBillingMonth(lateOnTheLastDay).toISOString(),
    "2026-06-30T18:30:00.000Z", // = 1 Jul 00:00 IST
  );

  // The two are one month apart — i.e. the boundary genuinely moved between them.
  assert.notEqual(
    startOfBillingMonth(justAfterIstMidnight).getTime(),
    startOfBillingMonth(lateOnTheLastDay).getTime(),
  );
});

test("billing month handles a year rollover in IST", async () => {
  const { startOfBillingMonth } = await import("../src/core/billing/usage");

  // 1 Jan 2027, 00:30 IST = 31 Dec 2026, 19:00 UTC.
  assert.equal(
    startOfBillingMonth(new Date("2026-12-31T19:00:00.000Z")).toISOString(),
    "2026-12-31T18:30:00.000Z", // = 1 Jan 2027 00:00 IST
  );
});

// ── fetch timeout ────────────────────────────────────────────────────────────
// Node's fetch has no default timeout, so a stalled upstream held a pg-boss job
// slot forever — and a job that hangs is never retried, unlike one that fails.

test("FetchTimeoutError names the endpoint but never leaks the query string", async () => {
  const { FetchTimeoutError } = await import("../src/lib/fetchWithTimeout");

  // Access tokens and webhook secrets ride in query params on the Graph and
  // Gupshup calls this wraps — the error message must not carry them into logs.
  const err = new FetchTimeoutError(
    "https://graph.facebook.com/v19.0/123/leads?access_token=SUPER_SECRET_TOKEN&fields=x",
    20_000,
  );
  assert.match(err.message, /graph\.facebook\.com\/v19\.0\/123\/leads/);
  assert.ok(!err.message.includes("SUPER_SECRET_TOKEN"), "token must not appear in the error");
  assert.ok(!err.message.includes("access_token"), "query string must be stripped entirely");
  assert.match(err.message, /timed out after 20000ms/);
  assert.equal(err.name, "FetchTimeoutError");

  // A non-URL string must not throw while being formatted.
  assert.match(new FetchTimeoutError("not a url", 500).message, /not a url/);
});

// ── Lead name sanitising ─────────────────────────────────────────────────────
// A WhatsApp profile name is whatever the sender typed. Interpolated straight
// into a greeting it produced "Namaste ....!" — the first thing a paying
// customer's lead sees. Rejecting must stay conservative: a real short or
// unusual name must never be discarded.

test("junk names never reach a greeting", async () => {
  const { cleanLeadName } = await import("../src/core/leads/leadName");

  // The one that actually shipped.
  assert.equal(cleanLeadName("...."), null);

  for (const junk of ["", "   ", ".", "-", "..", "!!!", "N/A", "n/a", "NA",
                      "null", "undefined", "Unknown", "test", "Customer", "guest"]) {
    assert.equal(cleanLeadName(junk), null, `"${junk}" must not be greeted by name`);
  }
});

test("real names survive, and only the first is used", async () => {
  const { cleanLeadName } = await import("../src/core/leads/leadName");

  assert.equal(cleanLeadName("Rahul"), "Rahul");
  assert.equal(cleanLeadName("Rahul Kumar Sharma"), "Rahul");   // "Namaste Rahul!", not the full name
  assert.equal(cleanLeadName("  Priya  "), "Priya");
  assert.equal(cleanLeadName("....Rahul"), "Rahul");            // junk stripped, name kept
  assert.equal(cleanLeadName("Rahul!!!"), "Rahul");
  assert.equal(cleanLeadName("अनुराग"), "अनुराग");                // Devanagari must survive
  assert.equal(cleanLeadName("José"), "José");                  // accents must survive
  assert.equal(cleanLeadName("O'Brien"), "O'Brien");
});

test("template greeting falls back to an honorific, never an empty placeholder", async () => {
  const { templateGreetingName } = await import("../src/core/leads/leadName");

  // An approved WhatsApp template has a fixed placeholder count, so {{1}} cannot
  // be blank — "Namaste ji!" reads naturally where "Namaste !" does not.
  assert.equal(templateGreetingName("...."), "ji");
  assert.equal(templateGreetingName(null), "ji");
  assert.equal(templateGreetingName("Rahul"), "Rahul");
  assert.equal(templateGreetingName(null, "Lead"), "Lead");
});

test("a junk name is dropped from the booking offer, not printed", async () => {
  const { buildOfferMessage } = await import("../src/core/pipeline/proposeAppointment");

  const junk = buildOfferMessage("....", ["aaj 7:00 PM"], "HINGLISH");
  assert.ok(!junk.includes("...."), "junk name must not appear");
  assert.match(junk, /^Perfect! Chaliye/);

  const real = buildOfferMessage("Rahul Sharma", ["aaj 7:00 PM"], "HINGLISH");
  assert.match(real, /^Perfect Rahul!/);
});

// ── Owner cancel command ─────────────────────────────────────────────────────
// Safety invariant #4: the AI can lock a time without the owner, so the owner
// must be able to unlock it with one word.

test("'cancel' is a command, never relayed to the customer", async () => {
  const { parseCommand } = await import("../src/core/pipeline/processOwnerCommand");

  // The dangerous failure: falling through to RELAY would forward the literal
  // word "cancel" to the lead as though the owner had typed them a message.
  for (const t of ["cancel", "Cancel", "CANCEL", "cancel it", "reschedule", "postpone", "can't make it", "nahi ho payega"]) {
    assert.equal(parseCommand(t).kind, "CANCEL", `"${t}" must cancel, not relay`);
  }
});

test("the existing command grammar is unchanged by the cancel addition", async () => {
  const { parseCommand } = await import("../src/core/pipeline/processOwnerCommand");

  assert.deepEqual(parseCommand("won"),    { kind: "STATUS", status: "CONVERTED" });
  assert.deepEqual(parseCommand("lost"),   { kind: "STATUS", status: "DISQUALIFIED" });
  assert.deepEqual(parseCommand("called"), { kind: "STATUS", status: "QUALIFIED" });
  assert.equal(parseCommand("snooze").kind, "SNOOZE");

  // A real message to the lead still relays — including one that merely mentions
  // cancelling rather than starting with it.
  assert.deepEqual(parseCommand("Sunday 11am theek hai?"), { kind: "RELAY", message: "Sunday 11am theek hai?" });
  assert.equal(parseCommand("sorry for the cancellation earlier").kind, "RELAY");
});
