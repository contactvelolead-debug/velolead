/**
 * Unit tests for billing-scope resolution — who pays, and whose usage pools.
 * Injected fake Prisma delegates, no database.
 *
 * The critical property under test is that a SOLO (STANDARD) customer resolves
 * to exactly its old behaviour — self-billing, scope of one — while an agency's
 * client inherits the agency's plan instead of being treated as unpaid.
 * Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { resolveBillingScope, resolveBillingState } from "../src/core/billing/billingScope";
import {
  isAgencyPlan,
  getEntitlements,
  PLAN_CATALOG,
  MONTHLY_PLAN_KEYS,
  AGENCY_MONTHLY_KEYS,
  agencyPlanFor,
} from "../src/billing/plans";

type FakeOrg = {
  id: string;
  type: "STANDARD" | "AGENCY" | "CLIENT";
  agencyId: string | null;
  trialEndsAt?: Date | null;
};
type FakeSub = { orgId: string; planKey: string; status: string };

function fakeClient(orgs: FakeOrg[], subs: FakeSub[] = []) {
  return {
    organization: {
      findUnique: async ({ where }: any) => orgs.find((o) => o.id === where.id) ?? null,
      findMany: async ({ where }: any) =>
        orgs.filter((o) => o.agencyId === where.agencyId).map((o) => ({ id: o.id })),
    },
    subscription: {
      findUnique: async ({ where }: any) => subs.find((s) => s.orgId === where.orgId) ?? null,
    },
  } as unknown as Pick<PrismaClient, "organization" | "subscription">;
}

const inFuture = new Date(Date.now() + 5 * 86_400_000);
const inPast   = new Date(Date.now() - 86_400_000);

// ── Solo customer: nothing may change ────────────────────────────────────────

test("STANDARD org bills for itself and pools with nobody", async () => {
  const client = fakeClient([{ id: "solo", type: "STANDARD", agencyId: null }]);

  assert.deepEqual(await resolveBillingScope("solo", client), {
    billingOrgId: "solo",
    scopeOrgIds:  ["solo"],
    inherited:    false,
  });
});

test("STANDARD org's access still comes from its own subscription", async () => {
  const client = fakeClient(
    [{ id: "solo", type: "STANDARD", agencyId: null, trialEndsAt: null }],
    [{ orgId: "solo", planKey: "growth_monthly", status: "ACTIVE" }],
  );

  const state = await resolveBillingState("solo", client);
  assert.equal(state.planKey, "growth_monthly");
  assert.equal(state.allowed, true);
  assert.equal(state.inherited, false);
});

test("STANDARD org on a live trial is allowed; an expired trial is not", async () => {
  const live = fakeClient([{ id: "a", type: "STANDARD", agencyId: null, trialEndsAt: inFuture }]);
  assert.equal((await resolveBillingState("a", live)).allowed, true);

  const dead = fakeClient([{ id: "a", type: "STANDARD", agencyId: null, trialEndsAt: inPast }]);
  assert.equal((await resolveBillingState("a", dead)).allowed, false);
});

// ── Agency + clients ─────────────────────────────────────────────────────────

const AGENCY_ORGS: FakeOrg[] = [
  { id: "agency", type: "AGENCY",   agencyId: null,     trialEndsAt: null },
  { id: "c1",     type: "CLIENT",   agencyId: "agency", trialEndsAt: null },
  { id: "c2",     type: "CLIENT",   agencyId: "agency", trialEndsAt: null },
  { id: "other",  type: "STANDARD", agencyId: null,     trialEndsAt: null },
];

test("AGENCY pools itself plus every client it manages", async () => {
  const scope = await resolveBillingScope("agency", fakeClient(AGENCY_ORGS));
  assert.equal(scope.billingOrgId, "agency");
  assert.equal(scope.inherited, false);
  assert.deepEqual(scope.scopeOrgIds.sort(), ["agency", "c1", "c2"]);
});

test("CLIENT bills via its agency and shares the agency's pool", async () => {
  const scope = await resolveBillingScope("c1", fakeClient(AGENCY_ORGS));
  assert.equal(scope.billingOrgId, "agency");
  assert.equal(scope.inherited, true);
  // Includes its sibling — one shared allowance, not one per client.
  assert.deepEqual(scope.scopeOrgIds.sort(), ["agency", "c1", "c2"]);
  // An unrelated org is never pulled into the pool.
  assert.equal(scope.scopeOrgIds.includes("other"), false);
});

test("CLIENT inherits the agency's ACTIVE plan — the blocker-A regression", async () => {
  // Before the fix this client had no subscription and no trial, so every lead
  // was billing-blocked and never messaged.
  const client = fakeClient(AGENCY_ORGS, [
    { orgId: "agency", planKey: "scale_monthly", status: "ACTIVE" },
  ]);

  const state = await resolveBillingState("c1", client);
  assert.equal(state.allowed, true);
  assert.equal(state.planKey, "scale_monthly");
  assert.equal(state.status, "ACTIVE");
  assert.equal(state.inherited, true);
});

test("CLIENT inherits the agency's TRIAL too", async () => {
  const orgs = AGENCY_ORGS.map((o) => (o.id === "agency" ? { ...o, trialEndsAt: inFuture } : o));
  const state = await resolveBillingState("c1", fakeClient(orgs));

  assert.equal(state.allowed, true);
  assert.equal(state.trialEndsAt?.getTime(), inFuture.getTime());
});

test("CLIENT is blocked when the AGENCY's subscription is blocked", async () => {
  const client = fakeClient(AGENCY_ORGS, [
    { orgId: "agency", planKey: "scale_monthly", status: "CANCELLED" },
  ]);
  assert.equal((await resolveBillingState("c1", client)).allowed, false);
});

// ── Defensive paths ──────────────────────────────────────────────────────────

test("orphaned CLIENT (no agencyId) falls back to self-billing, never unbillable", async () => {
  const scope = await resolveBillingScope("x", fakeClient([{ id: "x", type: "CLIENT", agencyId: null }]));
  assert.deepEqual(scope, { billingOrgId: "x", scopeOrgIds: ["x"], inherited: false });
});

test("a missing org still yields a well-formed self-billing scope", async () => {
  const scope = await resolveBillingScope("ghost", fakeClient([]));
  assert.deepEqual(scope, { billingOrgId: "ghost", scopeOrgIds: ["ghost"], inherited: false });
});

// ── Agency plan entitlements ─────────────────────────────────────────────────

test("only agency plans unlock agency mode", () => {
  // Client slots — not seats — are the agency pricing unit.
  assert.equal(isAgencyPlan("agency5_monthly"), true);
  assert.equal(isAgencyPlan("agency5_yearly"), true);
  assert.equal(isAgencyPlan("scale_monthly"), false);
  assert.equal(isAgencyPlan("starter_monthly"), false);
  // No plan at all (trial / lapsed) must never grant agency mode.
  assert.equal(isAgencyPlan(null), false);
  assert.equal(isAgencyPlan(undefined), false);
  assert.equal(isAgencyPlan("nonsense"), false);
});

test("agency entitlements price on client slots, with seats deliberately generous", () => {
  const agency = getEntitlements("agency5_monthly");
  const team   = getEntitlements("scale_monthly");

  assert.equal(agency.clientOrgs, PLAN_CATALOG.agency5_monthly.entitlements.clientOrgs);
  assert.equal(agency.leadCapPerMonth, PLAN_CATALOG.agency5_monthly.entitlements.leadCapPerMonth);
  // Seats must never be the constraint that forces an upgrade — hiring staff
  // must not cost an agency more while its client count is unchanged. Assert the
  // principle, not a magic multiple: comfortably past the biggest solo plan, and
  // at least two people per client business.
  assert.ok(agency.seats > team.seats * 2, "agency seats should clear the largest solo plan");
  assert.ok(agency.seats >= agency.clientOrgs * 2, "agency seats should allow 2+ people per client");
  // Non-agency plans grant zero client slots, so the /agency gate stays closed.
  assert.equal(team.clientOrgs, 0);
  assert.equal(getEntitlements(null).clientOrgs, 0);
});

test("agency yearly matches monthly entitlements (cycle changes price, not limits)", () => {
  assert.deepEqual(getEntitlements("agency5_yearly"), getEntitlements("agency5_monthly"));
});

test("EVERY plan stays profitable at its cap, even on the worst conversations", () => {
  // Cost per lead is CLAUDE ONLY: every production org sends on its own WhatsApp
  // credentials and Meta bills the customer directly, so messaging never reaches
  // our bill. Measured against the real prompts on Haiku 4.5 ($1/M in, $5/M out):
  //
  //   extreme   50% reply, 14 messages   ₹2.00   (~10 qualify runs, long transcript)
  //
  // The cap is the hard ceiling — past it getLeadUsage() blocks all paid work —
  // so cap × cost is genuinely the worst this can get. A cap set by "sounds
  // generous" rather than by margin is how a plan goes underwater at full usage,
  // which is exactly what the old Team tier did.
  const EXTREME_PAISE = 200;
  const FLOOR = 0.55;

  for (const key of MONTHLY_PLAN_KEYS) {
    const plan = PLAN_CATALOG[key];
    const cogs = (plan.entitlements.leadCapPerMonth ?? 0) * EXTREME_PAISE;
    const margin = (plan.amountPaise - cogs) / plan.amountPaise;
    assert.ok(
      margin > FLOOR,
      `${key}: ₹${cogs / 100} of cost against ₹${plan.amountPaise / 100} leaves ` +
      `${(margin * 100).toFixed(0)}% — under the ${FLOOR * 100}% floor`,
    );
  }
});

test("no plan goes underwater even if messaging ever lands back on our bill", () => {
  // The caps above assume the customer pays Meta. That is true today and it is
  // enforced (resolveWaTransport refuses the env fallback in production), but it
  // is a BUSINESS-MODEL assumption, not a law — reselling messages through a
  // partner account would put ₹3.98/lead back on us overnight. This is the
  // safety net for that day: the plans would earn less, but none of them would
  // cost more than it charges. If this ever fails, the caps must move BEFORE
  // any resold messaging ships.
  const ALL_IN_PAISE = 398;
  const SURVIVAL_FLOOR = 0.2;

  for (const key of MONTHLY_PLAN_KEYS) {
    const plan = PLAN_CATALOG[key];
    const cogs = (plan.entitlements.leadCapPerMonth ?? 0) * ALL_IN_PAISE;
    const margin = (plan.amountPaise - cogs) / plan.amountPaise;
    assert.ok(
      margin > SURVIVAL_FLOOR,
      `${key}: on all-in messaging costs this leaves only ${(margin * 100).toFixed(0)}%`,
    );
  }
});

test("the agency ladder never gets cheaper as you add a business", () => {
  // A tier that costs less than the one below it is an invitation to game the
  // pricing, and it makes the sales conversation impossible to defend.
  const tiers = AGENCY_MONTHLY_KEYS.map((k) => PLAN_CATALOG[k]);
  for (let i = 1; i < tiers.length; i++) {
    assert.ok(
      tiers[i].amountPaise > tiers[i - 1].amountPaise,
      `${tiers[i].key} must cost more than ${tiers[i - 1].key}`,
    );
    assert.ok(
      tiers[i].entitlements.clientOrgs > tiers[i - 1].entitlements.clientOrgs,
      `${tiers[i].key} must carry more client slots than ${tiers[i - 1].key}`,
    );
  }
});

test("agencyPlanFor picks the smallest tier that fits — 8 businesses buys the 10", () => {
  // An agency with one or two businesses is now offered the 3-slot plan, not the
  // 5. That is the point of the Agency 3 rung: ₹13,999 was the only way in, and
  // it is a large cheque for an agency that has not yet seen the product work.
  assert.equal(agencyPlanFor(1)?.entitlements.clientOrgs, 3);
  assert.equal(agencyPlanFor(3)?.entitlements.clientOrgs, 3);
  assert.equal(agencyPlanFor(5)?.entitlements.clientOrgs, 5);
  assert.equal(agencyPlanFor(8)?.entitlements.clientOrgs, 10);
  assert.equal(agencyPlanFor(30)?.entitlements.clientOrgs, 40);
  // Past the ladder there is no self-serve answer — that is a sales conversation.
  assert.equal(agencyPlanFor(500), null);
});

test("a self-referencing agency row cannot double-count itself in the pool", async () => {
  // Bad data: the agency lists itself as its own client.
  const scope = await resolveBillingScope("agency", fakeClient([
    { id: "agency", type: "AGENCY", agencyId: "agency" },
    { id: "c1",     type: "CLIENT", agencyId: "agency" },
  ]));
  assert.deepEqual(scope.scopeOrgIds.sort(), ["agency", "c1"]);
});
