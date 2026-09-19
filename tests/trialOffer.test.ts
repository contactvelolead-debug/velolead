/**
 * The free trial is a limited offer, not a door left open.
 *
 * Only the first TRIAL_SLOTS businesses to sign up get a trial, and a trial
 * answers at most TRIAL_LEAD_CAP leads. Before this, every signup got a trial on
 * Agency 5 limits — 2,500 leads — so one unpaid trial could cost ~₹5,000 in the
 * worst case, and there was no ceiling on how many could run at once.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  TRIAL_SLOTS,
  TRIAL_LEAD_CAP,
  TRIAL_OFFER_STARTS,
  trialEndsAtForNewOrg,
  trialSlotsLeft,
} from "@/core/billing/trialOffer";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const counter = (used: number) => ({ organization: { count: async () => used } }) as never;

test("the first TRIAL_SLOTS signups get a trial; the next one chooses a plan first", async () => {
  const now = new Date("2026-10-01T00:00:00Z");
  const lastSlot = await trialEndsAtForNewOrg(counter(TRIAL_SLOTS - 1), 7, now);
  assert.equal(lastSlot?.getTime(), now.getTime() + 7 * 24 * 60 * 60 * 1000);
  assert.equal(await trialEndsAtForNewOrg(counter(TRIAL_SLOTS), 7, now), null, "slot 31 gets no trial");
  assert.equal(await trialSlotsLeft(counter(TRIAL_SLOTS + 5)), 0, "never negative");
});

test("only production-era signups that actually got a trial use a slot", async () => {
  let where: unknown;
  await trialSlotsLeft({
    organization: { count: async (a: { where: unknown }) => { where = a.where; return 0; } },
  } as never);
  assert.deepEqual(where, { trialEndsAt: { not: null }, createdAt: { gte: TRIAL_OFFER_STARTS } });
});

test("a trial shows the whole product but answers only TRIAL_LEAD_CAP leads", () => {
  assert.equal(TRIAL_SLOTS, 30);
  assert.equal(TRIAL_LEAD_CAP, 150);
  assert.match(src("../src/core/billing/usage.ts"), /leadCapPerMonth: TRIAL_LEAD_CAP/);
});

test("sign-up asks the offer whether a trial is still available", () => {
  assert.match(src("../src/auth/currentUser.ts"), /trialEndsAt: await trialEndsAtForNewOrg\(tx, TRIAL_DAYS\)/);
});

test("no public page promises every signup a trial", () => {
  assert.match(src("../src/app/page.tsx"), /trialSlotsLeft\(\)/, "the home page reads how many places are left");
  for (const p of ["refund", "terms", "shipping"]) {
    const s = src(`../src/app/(legal)/${p}/page.tsx`);
    assert.equal(/Every new organisation gets/.test(s), false, `${p} must not promise every signup a trial`);
  }
});
