/**
 * Unit tests for per-org nudge cadence + IST quiet hours (pure logic — no DB).
 * Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_NUDGE,
  resolveNudgeConfig,
  istHour,
  isQuietHour,
  nextAllowedSendTime,
} from "../src/core/org/nudgeConfig";

/** Build a UTC instant for a given IST wall-clock hour on 2026-01-15. */
function atIst(hour: number, minute = 0): Date {
  // IST = UTC+5:30, so IST 21:00 is UTC 15:30 the same day.
  const utcMinutes = hour * 60 + minute - (5 * 60 + 30);
  return new Date(Date.UTC(2026, 0, 15, 0, utcMinutes));
}

test("resolveNudgeConfig falls back to defaults for missing/garbage config", () => {
  assert.deepEqual(resolveNudgeConfig(null), DEFAULT_NUDGE);
  assert.deepEqual(resolveNudgeConfig({}), DEFAULT_NUDGE);
  assert.deepEqual(resolveNudgeConfig({ nudge: "nope" }), DEFAULT_NUDGE);
  assert.deepEqual(resolveNudgeConfig({ nudge: { intervalMinutes: "abc" } }), DEFAULT_NUDGE);
});

test("resolveNudgeConfig clamps hostile values into a safe range", () => {
  // 0-minute interval would hammer the org's own WhatsApp number into a ban.
  assert.equal(resolveNudgeConfig({ nudge: { intervalMinutes: 0 } }).intervalMinutes, 5);
  assert.equal(resolveNudgeConfig({ nudge: { intervalMinutes: 99_999 } }).intervalMinutes, 1440);
  assert.equal(resolveNudgeConfig({ nudge: { maxAttempts: 0 } }).maxAttempts, 1);
  assert.equal(resolveNudgeConfig({ nudge: { maxAttempts: 999 } }).maxAttempts, 50);
  // Out-of-range hours fall back rather than producing a nonsense window.
  assert.deepEqual(
    resolveNudgeConfig({ nudge: { quietHours: { start: 40, end: -1 } } }).quietHours,
    DEFAULT_NUDGE.quietHours,
  );
});

test("resolveNudgeConfig honours a valid override", () => {
  assert.deepEqual(
    resolveNudgeConfig({ nudge: { enabled: false, intervalMinutes: 60, maxAttempts: 3, quietHours: { start: 22, end: 8 } } }),
    // handBackMinutes was not overridden, so it keeps its default.
    { enabled: false, intervalMinutes: 60, maxAttempts: 3, quietHours: { start: 22, end: 8 }, handBackMinutes: 30 },
  );
});

test("istHour converts UTC instants to IST wall-clock hours", () => {
  assert.equal(istHour(atIst(0)),  0);
  assert.equal(istHour(atIst(9)),  9);
  assert.equal(istHour(atIst(21)), 21);
  assert.equal(istHour(atIst(23, 59)), 23);
});

test("isQuietHour handles the default window that wraps midnight (21 → 9)", () => {
  const q = DEFAULT_NUDGE.quietHours;
  assert.equal(isQuietHour(atIst(22), q), true);  // late night
  assert.equal(isQuietHour(atIst(2),  q), true);  // small hours
  assert.equal(isQuietHour(atIst(8, 59), q), true);
  assert.equal(isQuietHour(atIst(9),  q), false); // window opens
  assert.equal(isQuietHour(atIst(14), q), false); // working day
  assert.equal(isQuietHour(atIst(20, 59), q), false);
  assert.equal(isQuietHour(atIst(21), q), true);  // window closes
});

test("isQuietHour handles a same-day window and the disabled case", () => {
  assert.equal(isQuietHour(atIst(14), { start: 13, end: 15 }), true);
  assert.equal(isQuietHour(atIst(16), { start: 13, end: 15 }), false);
  // start === end disables quiet hours entirely
  assert.equal(isQuietHour(atIst(3), { start: 0, end: 0 }), false);
});

test("nextAllowedSendTime resumes at the start of the quiet window's end hour", () => {
  const q = DEFAULT_NUDGE.quietHours; // 21 → 9

  // 22:00 IST → 09:00 IST the NEXT day.
  const fromLateNight = nextAllowedSendTime(atIst(22), q);
  assert.equal(istHour(fromLateNight), 9);
  assert.equal(fromLateNight.getTime(), atIst(9).getTime() + 86_400_000);

  // 02:00 IST → 09:00 IST the SAME day (only 7 hours later, not 31).
  const fromSmallHours = nextAllowedSendTime(atIst(2), q);
  assert.equal(fromSmallHours.getTime(), atIst(9).getTime());

  // Disabled quiet hours → send immediately.
  const now = atIst(3);
  assert.equal(nextAllowedSendTime(now, { start: 0, end: 0 }).getTime(), now.getTime());
});
