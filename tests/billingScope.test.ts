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
  AGENCY_CLIENT_SLOTS,
  AGENCY_LEAD_CAP,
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
    { orgId: "agency", planKey: "team_monthly", status: "ACTIVE" },
  ]);

  const state = await resolveBillingState("c1", client);
  assert.equal(state.allowed, true);
  assert.equal(state.planKey, "team_monthly");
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
    { orgId: "agency", planKey: "team_monthly", status: "CANCELLED" },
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
  assert.equal(isAgencyPlan("agency_monthly"), true);
  assert.equal(isAgencyPlan("agency_yearly"), true);
  assert.equal(isAgencyPlan("team_monthly"), false);
  assert.equal(isAgencyPlan("starter_monthly"), false);
  // No plan at all (trial / lapsed) must never grant agency mode.
  assert.equal(isAgencyPlan(null), false);
  assert.equal(isAgencyPlan(undefined), false);
  assert.equal(isAgencyPlan("nonsense"), false);
});

test("agency entitlements price on client slots, with seats deliberately generous", () => {
  const agency = getEntitlements("agency_monthly");
  const team   = getEntitlements("team_monthly");

  assert.equal(agency.clientOrgs, AGENCY_CLIENT_SLOTS);
  assert.equal(agency.leadCapPerMonth, AGENCY_LEAD_CAP);
  // Seats must not be the constraint that makes an agency upgrade — hiring
  // staff shouldn't cost them more when the client count is unchanged.
  assert.ok(agency.seats > team.seats * 4, "agency seats should dwarf Team's");
  // Non-agency plans grant zero client slots, so the /agency gate stays closed.
  assert.equal(team.clientOrgs, 0);
  assert.equal(getEntitlements(null).clientOrgs, 0);
});

test("agency yearly matches monthly entitlements (cycle changes price, not limits)", () => {
  assert.deepEqual(getEntitlements("agency_yearly"), getEntitlements("agency_monthly"));
});

test("agency cap keeps gross margin above 50% even at full utilisation", () => {
  // Blended COGS ≈ ₹0.81/lead. A cap sized on "sounds generous" instead of on
  // margin is how a plan silently goes underwater at 100% usage.
  const COGS_PER_LEAD_PAISE = 81;
  const plan = PLAN_CATALOG.agency_monthly;
  const cogsAtCap = (plan.entitlements.leadCapPerMonth ?? 0) * COGS_PER_LEAD_PAISE;

  assert.ok(
    cogsAtCap < plan.amountPaise * 0.5,
    `agency COGS at cap (₹${cogsAtCap / 100}) must stay under half of ₹${plan.amountPaise / 100}`,
  );
});

test("a self-referencing agency row cannot double-count itself in the pool", async () => {
  // Bad data: the agency lists itself as its own client.
  const scope = await resolveBillingScope("agency", fakeClient([
    { id: "agency", type: "AGENCY", agencyId: "agency" },
    { id: "c1",     type: "CLIENT", agencyId: "agency" },
  ]));
  assert.deepEqual(scope.scopeOrgIds.sort(), ["agency", "c1"]);
});
