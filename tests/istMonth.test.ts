/**
 * Analytics months must match the month billing counts a lead in. Billing uses
 * IST; analytics used toISOString() (UTC), so for the 5h30m after IST midnight
 * the dashboard and the invoice disagreed about which month a lead belonged to.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  currentIstMonth, istMonthRange, shiftIstMonth, isValidMonth,
} from "../src/core/analytics/istMonth";

test("just after IST midnight on the 1st, the month has already rolled", () => {
  // 2026-08-31T20:00:00Z is 01:30 IST on 1 September.
  assert.equal(currentIstMonth(new Date("2026-08-31T20:00:00Z")), "2026-09");
  // The UTC reading — what the old code did — would still say August.
  assert.equal(new Date("2026-08-31T20:00:00Z").toISOString().slice(0, 7), "2026-08");
});

test("just before IST midnight, the month has not rolled", () => {
  // 2026-08-31T18:00:00Z is 23:30 IST on 31 August.
  assert.equal(currentIstMonth(new Date("2026-08-31T18:00:00Z")), "2026-08");
});

test("the range starts at IST midnight, not UTC midnight", () => {
  const { from, to } = istMonthRange("2026-08");
  assert.equal(from.toISOString(), "2026-07-31T18:30:00.000Z"); // 00:00 IST, 1 Aug
  assert.equal(to.toISOString(),   "2026-08-31T18:29:59.999Z"); // last ms of 31 Aug IST
});

test("a lead created at 02:00 IST on the 1st falls in the NEW month", () => {
  const lead = new Date("2026-07-31T20:30:00Z"); // 02:00 IST, 1 August
  const aug  = istMonthRange("2026-08");
  const jul  = istMonthRange("2026-07");
  assert.ok(lead >= aug.from && lead <= aug.to, "should be August");
  assert.ok(!(lead >= jul.from && lead <= jul.to), "must not also be July");
});

test("ranges tile with no gap and no overlap", () => {
  const jul = istMonthRange("2026-07");
  const aug = istMonthRange("2026-08");
  assert.equal(aug.from.getTime() - jul.to.getTime(), 1);
});

test("February and a leap year are bounded correctly", () => {
  const feb = istMonthRange("2028-02"); // 2028 is a leap year
  assert.equal(feb.from.toISOString(), "2028-01-31T18:30:00.000Z");
  assert.equal(feb.to.toISOString(),   "2028-02-29T18:29:59.999Z");
});

test("shifting crosses a year boundary in both directions", () => {
  assert.equal(shiftIstMonth("2026-01", -1), "2025-12");
  assert.equal(shiftIstMonth("2026-12",  1), "2027-01");
  assert.equal(shiftIstMonth("2026-08",  0), "2026-08");
});

test("month validation", () => {
  assert.ok(isValidMonth("2026-08"));
  assert.equal(isValidMonth("2026-8"), false);
  assert.equal(isValidMonth(undefined), false);
});
