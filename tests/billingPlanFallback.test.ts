/**
 * A plan card must never offer a checkout that cannot open.
 *
 * Plan ids are created in Razorpay one at a time, and a tier can exist in the
 * ladder long before its plan does. The agency cards already handled this — no
 * plan id, "Talk to us". The individual cards did not: Growth, Scale and every
 * yearly plan rendered a live "Choose" button whether or not a Razorpay plan
 * existed, and clicking it returned a 503 "Plan not available". A customer ready
 * to pay met an error on the one button that takes money.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const billing = read("../src/app/(dashboard)/billing/page.tsx");

const start = billing.indexOf("function PlanCard(");
const end   = billing.indexOf("// ── page", start);
const card  = billing.slice(start, end);

test("an individual plan with no Razorpay plan id offers Talk to us, not a checkout that fails", () => {
  assert.ok(start > 0 && end > start, "PlanCard must exist in the billing page");
  assert.match(card, /razorpayPlanId\(\)/, "PlanCard must check whether the plan can actually be bought");
  assert.ok(card.includes("Talk to us"), "a plan with no id must fall back to Talk to us");
});

test("the agency ladder keeps the same fallback", () => {
  assert.match(billing, /const selfServe = Boolean\(plan\.razorpayPlanId\(\)\);/);
});

test("the checkout route still refuses a plan with no id, as a second line of defence", () => {
  const route = read("../src/app/api/billing/checkout/route.ts");
  assert.match(route, /if \(!razorpayPlanId\) \{/);
});
