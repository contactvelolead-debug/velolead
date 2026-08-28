/**
 * IndiaMART's API takes IST wall-clock timestamps. Rendering them with the
 * server's LOCAL clock meant a UTC host asked for a window ending 5h30m early,
 * and every lead inside that gap was never fetched.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { toImDate } from "../src/sources/indiamart/indiaMartSource";

test("an instant renders as its IST wall clock, not UTC", () => {
  // 2026-08-27T18:00:00Z is 23:30 IST the same day.
  assert.equal(toImDate(new Date("2026-08-27T18:00:00Z")), "27-Aug-2026 23:30:00");
});

test("an instant that crosses IST midnight rolls the date forward", () => {
  // 2026-08-27T19:00:00Z is 00:30 IST on the 28th.
  assert.equal(toImDate(new Date("2026-08-27T19:00:00Z")), "28-Aug-2026 00:30:00");
});

test("midnight UTC is 05:30 the same IST day", () => {
  assert.equal(toImDate(new Date("2026-08-27T00:00:00Z")), "27-Aug-2026 05:30:00");
});

test("a month boundary rolls correctly", () => {
  // 2026-08-31T19:00:00Z is 00:30 IST on 1 September.
  assert.equal(toImDate(new Date("2026-08-31T19:00:00Z")), "01-Sep-2026 00:30:00");
});

test("the result does not depend on the server's own timezone", () => {
  const before = process.env.TZ;
  const d = new Date("2026-08-27T18:00:00Z");
  const expected = "27-Aug-2026 23:30:00";
  for (const tz of ["UTC", "America/New_York", "Asia/Kolkata"]) {
    process.env.TZ = tz;
    assert.equal(toImDate(d), expected, `wrong under TZ=${tz}`);
  }
  process.env.TZ = before;
});
