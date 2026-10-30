/**
 * Per-org owner-nudge cadence + quiet hours.
 *
 * The nudge loop exists so a HOT lead is never missed — but an un-tunable loop that
 * fires 10 times through the night is a reason to mute Velolead, which defeats the
 * whole point. Owners can therefore tune the cadence, and quiet hours are enforced
 * by default so reminders never arrive at 2am.
 *
 * Stored in Organization.config.nudge (all fields optional):
 *   {
 *     "nudge": {
 *       "enabled": true,
 *       "intervalMinutes": 30,
 *       "maxAttempts": 10,
 *       "quietHours": { "start": 21, "end": 9 }   // 21:00 → 09:00 IST, inclusive start
 *     }
 *   }
 *
 * No DB / env imports here so this stays trivially unit-testable (mirrors ownerNotify).
 */

export interface NudgeConfig {
  enabled:         boolean;
  intervalMinutes: number;
  maxAttempts:     number;
  /** Local-hour window during which reminders are held. start === end ⇒ disabled. */
  quietHours:      { start: number; end: number };
  /**
   * Human-takeover safety net (humanTakeover.ts). When the owner has taken over a
   * lead and the customer then writes and waits this many minutes with no reply
   * from the owner, the AI takes the conversation back and answers. 0 = never.
   * Independent of `enabled`: switching reminders off must not strand customers.
   */
  handBackMinutes: number;
}

// India has no DST, so a fixed offset is exact and avoids an Intl/tz dependency.
const IST_OFFSET_MINUTES = 5 * 60 + 30;

export const DEFAULT_NUDGE: NudgeConfig = {
  enabled:         true,
  intervalMinutes: 30,
  maxAttempts:     10,
  quietHours:      { start: 21, end: 9 }, // hold 21:00–08:59 IST
  handBackMinutes: 30,
};

/** 0 (off) stays 0; anything else is held to 5 min … 24 h. */
const clampHandBack = (v: unknown, fallback: number): number => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  if (n <= 0) return 0;
  return Math.min(1440, Math.max(5, Math.round(n)));
};

const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

const clampHour = (v: unknown, fallback: number): number => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 23) return fallback;
  return Math.floor(n);
};

/** Resolve an org's nudge settings, falling back to safe defaults on any bad input. */
export function resolveNudgeConfig(orgConfig: unknown): NudgeConfig {
  const raw = (orgConfig as Record<string, unknown> | null)?.nudge as
    | Partial<NudgeConfig>
    | undefined;
  if (!raw || typeof raw !== "object") return DEFAULT_NUDGE;

  const q = (raw.quietHours ?? {}) as Partial<NudgeConfig["quietHours"]>;
  return {
    enabled:         typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_NUDGE.enabled,
    // 5 min floor stops a misconfigured org from hammering its own WhatsApp number
    // into a spam-report ban; 24 h ceiling keeps the loop meaningful.
    intervalMinutes: clampInt(raw.intervalMinutes, 5, 1440, DEFAULT_NUDGE.intervalMinutes),
    maxAttempts:     clampInt(raw.maxAttempts, 1, 50, DEFAULT_NUDGE.maxAttempts),
    quietHours: {
      start: clampHour(q.start, DEFAULT_NUDGE.quietHours.start),
      end:   clampHour(q.end,   DEFAULT_NUDGE.quietHours.end),
    },
    handBackMinutes: raw.handBackMinutes === undefined
      ? DEFAULT_NUDGE.handBackMinutes
      : clampHandBack(raw.handBackMinutes, DEFAULT_NUDGE.handBackMinutes),
  };
}

/** Hour-of-day (0–23) in IST for an absolute instant. */
export function istHour(at: Date): number {
  return Math.floor(
    ((at.getTime() + IST_OFFSET_MINUTES * 60_000) / 3_600_000) % 24,
  );
}

/**
 * True when `at` falls inside the quiet window. Handles windows that wrap midnight
 * (21 → 9) as well as same-day windows (13 → 15). start === end disables quiet hours.
 */
export function isQuietHour(at: Date, { start, end }: NudgeConfig["quietHours"]): boolean {
  if (start === end) return false;
  const h = istHour(at);
  return start < end
    ? h >= start && h < end   // same-day window
    : h >= start || h < end;  // wraps midnight
}

/**
 * The next instant at which a held reminder may be delivered: the start of the hour
 * `quietHours.end` in IST, on the first day where that lies in the future.
 */
export function nextAllowedSendTime(at: Date, { start, end }: NudgeConfig["quietHours"]): Date {
  if (start === end) return at;

  // Work in "IST wall-clock ms" so date arithmetic needs no timezone library, then
  // shift the result back to real UTC at the end.
  const istMs      = at.getTime() + IST_OFFSET_MINUTES * 60_000;
  const dayStartMs = Math.floor(istMs / 86_400_000) * 86_400_000;

  let targetIstMs = dayStartMs + end * 3_600_000;
  if (targetIstMs <= istMs) targetIstMs += 86_400_000; // already past today → tomorrow

  return new Date(targetIstMs - IST_OFFSET_MINUTES * 60_000);
}
