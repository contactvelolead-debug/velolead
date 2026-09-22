/**
 * The public front door.
 *
 * "/" used to redirect straight to /dashboard, so every signed-out visitor — a
 * prospect, or a payment-gateway reviewer checking what this business sells and
 * for how much — landed on a bare sign-in form: no product, no price, no policy
 * links. These tests keep that page honest and keep it from drifting away from
 * what the code actually charges and grants.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const page = read("../src/app/page.tsx");

test("signed-in users still go straight to the app", () => {
  assert.match(page, /const \{ userId \} = await auth\(\);/);
  assert.match(page, /if \(userId\) redirect\("\/dashboard"\);/);
});

test("prices come from the plan ladder, never typed into the page", () => {
  assert.match(page, /from "@\/billing\/planTiers"/, "the page must read tiers from planTiers.ts");
  // A price typed by hand is a price that disagrees with checkout the day a tier changes.
  assert.equal(/₹\s?\d/.test(page), false, "no hardcoded rupee amounts on the public page");
});

test("every policy a reviewer looks for is linked from the page", () => {
  // Razorpay's India activation list: About, Contact, Pricing (this page), Terms,
  // Privacy, Refunds — plus Shipping, which its checks also look for on digital businesses.
  for (const href of ["/about", "/terms", "/privacy", "/refund", "/shipping", "/contact"]) {
    assert.ok(page.includes(`href="${href}"`), `${href} must be linked from the public page`);
  }
});

test("the trial promised on the page is the trial the code grants", () => {
  const days = /const TRIAL_DAYS = (\d+);/.exec(read("../src/auth/currentUser.ts"))?.[1];
  assert.ok(days, "TRIAL_DAYS must be a literal");
  assert.ok(
    page.includes(`${days}-day free trial`),
    `the page must promise a ${days}-day trial — the length the code actually grants`,
  );
});

test("an agency can start from the pricing table, not only the individual plans", () => {
  // The agency tiers were a comparison table with no way to act on it — the one
  // customer this product is aimed at had no button anywhere on the page.
  const table = page.slice(page.indexOf("AGENCY.map("), page.indexOf("</table>"));
  assert.match(table, /href="\/sign-up"/, "every agency tier row needs a way to start");
});
