/**
 * Per-org appointment-booking settings — the owner's pre-authorised availability.
 *
 * ── Why this shape ───────────────────────────────────────────────────────────
 * The Air Canada rule (Moffatt v. Air Canada, 2024): the BUSINESS is liable for
 * what its AI promises. So the AI never invents a time — it may only offer slots
 * generated from THIS config. Everything the AI is allowed to commit to lives
 * here, entered by the owner, exactly like Offering.priceText.
 *
 * Stored in Organization.config.booking (every field optional):
 *   {
 *     "booking": {
 *       "enabled": true,
 *       "availability": [{ "day": 1, "start": "19:00", "end": "20:30" }],
 *       "slotMinutes": 30, "durationMins": 30,
 *       "maxPerSlot": 1, "maxPerDay": 10,
 *       "minNoticeMinutes": 60, "horizonDays": 7,
 *       "holdMinutes": 60, "offerCount": 3
 *     }
 *   }
 *
 * OFF by default. An org that never touches this behaves exactly as it did
 * before Phase 1 existed.
 *
 * No DB / env imports so this stays trivially unit-testable (mirrors nudgeConfig).
 */

/** One recurring availability window, in IST wall-clock. day: 0 = Sunday. */
export interface DayWindow {
  day:   number; // 0–6, 0 = Sunday
  start: string; // "HH:MM", 24h
  end:   string; // "HH:MM", 24h — must be after start
}

export interface BookingConfig {
  enabled:          boolean;
  availability:     DayWindow[];
  /** Granularity the availability windows are chopped into. */
  slotMinutes:      number;
  /** How long one appointment blocks the owner (shown to the lead). */
  durationMins:     number;
  /** Leads the owner can handle in ONE window. 1 = exclusive (site visit,
   *  clinic). 5 = a calling window — "first 5 between 7:00 and 7:30". */
  maxPerSlot:       number;
  /** Ceiling across all slots in a day, so one evening can't absorb 40 calls. */
  maxPerDay:        number;
  /** Earliest a slot may be offered — never "in 5 minutes". */
  minNoticeMinutes: number;
  /** How far ahead slots may be offered. */
  horizonDays:      number;
  /** How long a PROPOSED appointment reserves capacity before it frees again. */
  holdMinutes:      number;
  /** How many options the AI presents. */
  offerCount:       number;
}

// India has no DST, so a fixed offset is exact and avoids an Intl/tz dependency.
// Same constant and reasoning as nudgeConfig.ts.
export const IST_OFFSET_MINUTES = 5 * 60 + 30;

export const DEFAULT_BOOKING: BookingConfig = {
  // OFF by default: booking commits the owner's time, so it is always opt-in.
  enabled:          false,
  availability:     [],
  slotMinutes:      30,
  durationMins:     30,
  maxPerSlot:       1,
  maxPerDay:        10,
  minNoticeMinutes: 60,
  horizonDays:      7,
  holdMinutes:      60,
  offerCount:       3,
};

const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

/** "HH:MM" → minutes since midnight, or null when unparseable. */
export function parseHhMm(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(v);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/** minutes-since-midnight → "HH:MM" (zero-padded). */
export function formatHhMm(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/**
 * Keep only windows that are structurally sound. A malformed window is DROPPED
 * rather than repaired: guessing what the owner meant is exactly how an AI ends
 * up promising a time nobody agreed to.
 */
function sanitizeAvailability(raw: unknown): DayWindow[] {
  if (!Array.isArray(raw)) return [];
  const out: DayWindow[] = [];
  for (const w of raw) {
    if (!w || typeof w !== "object") continue;
    const rec = w as Record<string, unknown>;
    const day = typeof rec.day === "number" ? rec.day : Number(rec.day);
    if (!Number.isInteger(day) || day < 0 || day > 6) continue;

    const start = parseHhMm(rec.start);
    const end   = parseHhMm(rec.end);
    if (start === null || end === null || end <= start) continue; // no overnight windows

    out.push({ day, start: formatHhMm(start), end: formatHhMm(end) });
    if (out.length >= 40) break; // sanity ceiling — ~6 windows/day
  }
  return out;
}

/** Resolve an org's booking settings, falling back to safe defaults on bad input. */
export function resolveBookingConfig(orgConfig: unknown): BookingConfig {
  const raw = (orgConfig as Record<string, unknown> | null)?.booking as
    | Partial<BookingConfig>
    | undefined;
  if (!raw || typeof raw !== "object") return DEFAULT_BOOKING;

  const availability = sanitizeAvailability(raw.availability);

  return {
    // Booking with zero usable windows is the same as booking off — collapsing it
    // here means every caller gets one honest boolean instead of each having to
    // remember the "enabled but nothing configured" case.
    enabled:          (typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_BOOKING.enabled) && availability.length > 0,
    availability,
    slotMinutes:      clampInt(raw.slotMinutes,      15, 120,  DEFAULT_BOOKING.slotMinutes),
    durationMins:     clampInt(raw.durationMins,     10, 240,  DEFAULT_BOOKING.durationMins),
    maxPerSlot:       clampInt(raw.maxPerSlot,        1,  20,  DEFAULT_BOOKING.maxPerSlot),
    maxPerDay:        clampInt(raw.maxPerDay,         1, 100,  DEFAULT_BOOKING.maxPerDay),
    minNoticeMinutes: clampInt(raw.minNoticeMinutes,  0, 1440, DEFAULT_BOOKING.minNoticeMinutes),
    horizonDays:      clampInt(raw.horizonDays,       1,  30,  DEFAULT_BOOKING.horizonDays),
    holdMinutes:      clampInt(raw.holdMinutes,       5, 1440, DEFAULT_BOOKING.holdMinutes),
    offerCount:       clampInt(raw.offerCount,        2,   4,  DEFAULT_BOOKING.offerCount),
  };
}

/**
 * True when the owner has said booking is on, regardless of whether any window is
 * configured yet. resolveBookingConfig().enabled deliberately folds in "has at
 * least one window"; this reports the raw INTENT so setupStatus can tell the owner
 * "booking is on but you haven't set any times" instead of silently doing nothing.
 */
export function bookingIntentEnabled(orgConfig: unknown): boolean {
  const raw = (orgConfig as Record<string, unknown> | null)?.booking as
    | Partial<BookingConfig>
    | undefined;
  return !!raw && typeof raw === "object" && raw.enabled === true;
}
