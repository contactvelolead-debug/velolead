/**
 * No customer could ever pay.
 *
 * Every checkout asked Razorpay for a subscription with total_count: 0, commented
 * "0 = recurring until cancelled". Razorpay rejects that outright — "The total
 * count must be at least 1" — and has no open-ended subscription at all: one must
 * be bounded by a number of billing cycles or an end date, up to 100 years. So
 * subscriptions.create failed before the payment modal could open, on every plan,
 * for every customer. The line dated from the initial commit and nothing tested it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { subscriptionTotalCount } from "@/billing/plans";

test("a subscription is bounded the way Razorpay requires: at least 1 cycle, at most 100 years", () => {
  const monthly = subscriptionTotalCount("monthly");
  const yearly  = subscriptionTotalCount("yearly");
  assert.ok(Number.isInteger(monthly) && monthly >= 1 && monthly <= 100 * 12, `monthly total_count ${monthly} is outside 1..1200`);
  assert.ok(Number.isInteger(yearly)  && yearly  >= 1 && yearly  <= 100,      `yearly total_count ${yearly} is outside 1..100`);
  // The same length of commitment whichever cycle is bought.
  assert.equal(monthly, yearly * 12);
});

test("checkout derives total_count from the plan's cycle and never sends 0", () => {
  const route = readFileSync(new URL("../src/app/api/billing/checkout/route.ts", import.meta.url), "utf8");
  assert.equal(/total_count:\s*0\b/.test(route), false, "Razorpay rejects total_count 0");
  assert.match(route, /total_count:\s*subscriptionTotalCount\(/, "total_count must come from subscriptionTotalCount");
});
