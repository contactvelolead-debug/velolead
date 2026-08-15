/**
 * Pure slot maths for appointment booking. NO database, NO clock, NO env — `now`
 * and `used` are always parameters. That is what makes the whole allocation
 * unit-testable, and it is why the load-aware behaviour below can be verified
 * without standing up Postgres.
 *
 * ── Where the "intelligence" actually lives ──────────────────────────────────
 * There is no scheduling heuristic to tune and no extra LLM call. Earliest-
 * available-first ranking, combined with maxPerSlot / maxPerDay capacity, gives
 * the behaviour the product needs for free:
 *
 *   maxPerSlot = 5 → leads 1-5 all land on 7:00 PM, lead 6 rolls to 7:30 PM,
 *   and once the day hits maxPerDay everything rolls to tomorrow.
 *
 * Volume changes the answer because volume changes `used`. More leads
 * automatically means a later, honest time — never an over-promised one.
 *
 * All wall-clock reasoning happens in IST (fixed +05:30, India has no DST),
 * converting to real UTC instants only at the very end.
 */
import {
  IST_OFFSET_MINUTES,
  parseHhMm,
  type BookingConfig,
} from "@/core/org/bookingConfig";

const MS_PER_MIN  = 60_000;
const MS_PER_DAY  = 86_400_000;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * MS_PER_MIN;

// ── IST calendar helpers ─────────────────────────────────────────────────────

/** Days since the epoch, counted in IST. The stable key for "which day". */
export function istDayIndex(at: Date): number {
  return Math.floor((at.getTime() + IST_OFFSET_MS) / MS_PER_DAY);
}

/** UTC instant (ms) of IST-midnight for a given IST day index. */
export function istDayStartMs(dayIndex: number): number {
  return dayIndex * MS_PER_DAY - IST_OFFSET_MS;
}

/** Day of week for an IST day index. 0 = Sunday (epoch day 0 was a Thursday). */
export function istDayOfWeek(dayIndex: number): number {
  return (((dayIndex + 4) % 7) + 7) % 7;
}

/** Minute-of-day (0–1439) in IST for an absolute instant. */
export function istMinuteOfDay(at: Date): number {
  return Math.floor(((at.getTime() + IST_OFFSET_MS) % MS_PER_DAY) / MS_PER_MIN);
}

// ── Capacity input ───────────────────────────────────────────────────────────

export interface SlotUsage {
  /** ISO string of a slot start → how many appointments currently hold it. */
  perSlot: Map<string, number>;
  /** IST day index → how many CONFIRMED appointments that day already has. */
  perDay:  Map<number, number>;
}

export const EMPTY_USAGE: SlotUsage = { perSlot: new Map(), perDay: new Map() };

// ── Lead preference ──────────────────────────────────────────────────────────

/**
 * A soft preference extracted from what the lead said ("after 7", "kal").
 * Matching slots are ranked FIRST; non-matching ones are still returned after
 * them, never filtered away — a lead must always be given something to pick.
 */
export interface SlotHint {
  /** Earliest acceptable IST minute-of-day. */
  afterMinute?:  number;
  /** Latest acceptable IST minute-of-day. */
  beforeMinute?: number;
  /** Preferred day, as an offset from today in IST. 0 = today, 1 = tomorrow. */
  dayOffset?:    number;
}

function matchesHint(slot: Date, todayIndex: number, hint: SlotHint): boolean {
  const minute = istMinuteOfDay(slot);
  if (hint.afterMinute  !== undefined && minute <  hint.afterMinute)  return false;
  if (hint.beforeMinute !== undefined && minute >= hint.beforeMinute) return false;
  if (hint.dayOffset    !== undefined && istDayIndex(slot) !== todayIndex + hint.dayOffset) return false;
  return true;
}

// ── Slot generation ──────────────────────────────────────────────────────────

/**
 * Every candidate slot inside the horizon, ignoring capacity and notice.
 * Exported for the settings UI so an owner can preview what their availability
 * actually produces before any lead is affected.
 */
export function expandAvailability(cfg: BookingConfig, now: Date): Date[] {
  const today = istDayIndex(now);
  const out: Date[] = [];

  for (let offset = 0; offset < cfg.horizonDays; offset++) {
    const dayIndex = today + offset;
    const dow      = istDayOfWeek(dayIndex);
    const dayStart = istDayStartMs(dayIndex);

    for (const w of cfg.availability) {
      if (w.day !== dow) continue;
      const startMin = parseHhMm(w.start);
      const endMin   = parseHhMm(w.end);
      if (startMin === null || endMin === null) continue; // already sanitized, belt & braces

      // The appointment must FIT inside the window — otherwise we would promise a
      // 30-minute visit in a 10-minute tail.
      for (let m = startMin; m + cfg.durationMins <= endMin; m += cfg.slotMinutes) {
        out.push(new Date(dayStart + m * MS_PER_MIN));
      }
    }
  }

  out.sort((a, b) => a.getTime() - b.getTime());
  return out;
}

export interface GenerateSlotsResult {
  slots: Date[];
  /** Why nothing could be offered — drives the owner-facing notice. */
  reason: "ok" | "disabled" | "no_availability" | "fully_booked";
}

/**
 * The slots to offer this lead, best first, at most cfg.offerCount of them.
 *
 * Filters, in order:
 *   1. too soon        — before now + minNoticeMinutes
 *   2. slot full       — maxPerSlot already held
 *   3. day full        — maxPerDay confirmed that IST day
 * then ranks hint-matching slots first and truncates to offerCount.
 */
export function generateSlots(
  cfg:   BookingConfig,
  now:   Date,
  used:  SlotUsage = EMPTY_USAGE,
  hint?: SlotHint,
): GenerateSlotsResult {
  if (!cfg.enabled)                 return { slots: [], reason: "disabled" };
  if (cfg.availability.length === 0) return { slots: [], reason: "no_availability" };

  const candidates = expandAvailability(cfg, now);
  if (candidates.length === 0) return { slots: [], reason: "no_availability" };

  const earliestMs = now.getTime() + cfg.minNoticeMinutes * MS_PER_MIN;
  const today      = istDayIndex(now);

  const open = candidates.filter((slot) => {
    if (slot.getTime() < earliestMs) return false;
    if ((used.perSlot.get(slot.toISOString()) ?? 0) >= cfg.maxPerSlot) return false;
    if ((used.perDay.get(istDayIndex(slot))  ?? 0) >= cfg.maxPerDay)  return false;
    return true;
  });

  if (open.length === 0) return { slots: [], reason: "fully_booked" };

  // Rank: hint-matching first, then earliest. `open` is already time-sorted and
  // Array.sort is stable, so equal ranks keep earliest-first ordering.
  const ranked = hint
    ? [...open].sort(
        (a, b) => Number(!matchesHint(a, today, hint)) - Number(!matchesHint(b, today, hint)),
      )
    : open;

  return { slots: ranked.slice(0, cfg.offerCount), reason: "ok" };
}

// ── Display ──────────────────────────────────────────────────────────────────

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** "7:00 PM" in IST — the 12-hour form Indian owners and leads actually read. */
export function formatIstTime(at: Date): string {
  const minute = istMinuteOfDay(at);
  const h24 = Math.floor(minute / 60);
  const mm  = String(minute % 60).padStart(2, "0");
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mm} ${h24 < 12 ? "AM" : "PM"}`;
}

/**
 * Lead-facing slot label: "aaj 7:00 PM", "kal 7:00 PM", "Thu 7:00 PM".
 * Hinglish day words because that is the product's voice; the time itself is
 * unambiguous in every language.
 */
export function formatSlotLabel(at: Date, now: Date): string {
  const diff = istDayIndex(at) - istDayIndex(now);
  const day =
    diff === 0 ? "aaj" :
    diff === 1 ? "kal" :
    WEEKDAY_SHORT[istDayOfWeek(istDayIndex(at))];
  return `${day} ${formatIstTime(at)}`;
}

/** Owner-facing label — same time, English day words, for the agenda + alerts. */
export function formatSlotLabelEn(at: Date, now: Date): string {
  const diff = istDayIndex(at) - istDayIndex(now);
  const day =
    diff === 0 ? "today" :
    diff === 1 ? "tomorrow" :
    WEEKDAY_SHORT[istDayOfWeek(istDayIndex(at))];
  return `${day} ${formatIstTime(at)}`;
}
