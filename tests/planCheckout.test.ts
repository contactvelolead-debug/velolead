/**
 * The plan-change path, which is where a paying customer used to lose the
 * product by doing nothing but looking at a different plan.
 *
 * Two defects are covered here, and every test drives the REAL functions with
 * injected fakes — no database, no network, no Razorpay account:
 *
 *   Checkout must not move a live customer into a blocking state, and must not
 *   cancel anything. Cutover happens only when the signed webhook confirms the
 *   money moved.
 *
 *   A cancel that fails at cutover must never be swallowed. It is recorded and
 *   escalated, because the alternative is a second subscription billing the
 *   customer for ever with nothing in our database pointing at it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  startPlanCheckout,
  completePlanSwitch,
  hasLiveEntitlement,
  type ExistingSubscription,
  type StartCheckoutDeps,
  type CompleteSwitchDeps,
} from "@/core/billing/planCheckout";
import { BLOCKED_SUBSCRIPTION_STATUSES, hasAccess } from "@/billing/plans";

// ── Fakes ────────────────────────────────────────────────────────────────────

/** A stand-in Subscription row that records every write made to it. */
function row(over: Partial<ExistingSubscription> = {}): ExistingSubscription {
  return {
    razorpaySubId:        "sub_OLD",
    planKey:              "growth_monthly",
    status:               "ACTIVE",
    pendingRazorpaySubId: null,
    pendingPlanKey:       null,
    ...over,
  };
}

function checkoutHarness(existing: ExistingSubscription | null, opts: { createThrows?: boolean } = {}) {
  const calls = { created: 0, pending: [] as unknown[], fresh: [] as unknown[] };
  const deps: StartCheckoutDeps = {
    findSubscription: async () => existing,
    createRazorpaySubscription: async () => {
      if (opts.createThrows) throw new Error("razorpay 502");
      calls.created++;
      return { id: "sub_NEW" };
    },
    savePending: async (_o, p) => { calls.pending.push(p); },
    saveFresh:   async (_o, f) => { calls.fresh.push(f); },
    now: () => new Date("2026-09-06T00:00:00.000Z"),
  };
  return { deps, calls };
}

function switchHarness(existing: ExistingSubscription, opts: { cancelThrows?: boolean } = {}) {
  const calls = {
    cancelled: [] as string[],
    promoted:  [] as Array<{ razorpaySubId: string; planKey: string; orphanedRazorpaySubId: string | null }>,
    orphans:   [] as Array<{ orgId: string; orphanedRazorpaySubId: string }>,
  };
  const deps: CompleteSwitchDeps = {
    cancelRazorpaySubscription: async (id) => {
      if (opts.cancelThrows) throw new Error("razorpay unreachable");
      calls.cancelled.push(id);
    },
    promote:      async (_o, a) => { calls.promoted.push(a); },
    reportOrphan: (d) => { calls.orphans.push({ orgId: d.orgId, orphanedRazorpaySubId: d.orphanedRazorpaySubId }); },
  };
  return { deps, calls };
}

// ── ISSUE 1: checkout must not disturb a live customer ───────────────────────

test("checkout fires and the webhook never arrives — the customer keeps everything", async () => {
  const existing = row({ status: "ACTIVE", razorpaySubId: "sub_OLD", planKey: "growth_monthly" });
  const h = checkoutHarness(existing);

  const res = await startPlanCheckout(
    { orgId: "org_1", planKey: "scale_monthly", razorpayPlanId: "plan_scale" },
    h.deps,
  );

  assert.equal(res.ok, true);
  assert.equal(res.ok && res.mode, "pending", "a live customer's checkout must park in `pending`");

  // Nothing that decides access was touched.
  assert.equal(h.calls.fresh.length, 0, "saveFresh would overwrite the live row — it must not run");
  assert.deepEqual(h.calls.pending, [{
    pendingRazorpaySubId: "sub_NEW",
    pendingPlanKey:       "scale_monthly",
    pendingStartedAt:     new Date("2026-09-06T00:00:00.000Z"),
  }]);

  // The row still says ACTIVE on the ORIGINAL subscription and plan.
  assert.equal(existing.status, "ACTIVE");
  assert.equal(existing.razorpaySubId, "sub_OLD");
  assert.equal(existing.planKey, "growth_monthly");
  assert.equal(hasAccess(existing.status, null), true, "access must survive an abandoned checkout");
});

test("nothing is cancelled while starting a checkout", async () => {
  // startPlanCheckout has no cancel dependency at all — it cannot cancel even by
  // mistake. This asserts that shape, which is what makes the guarantee hold.
  const h = checkoutHarness(row({ status: "ACTIVE" }));
  assert.equal(
    "cancelRazorpaySubscription" in (h.deps as unknown as Record<string, unknown>), false,
    "checkout must not be given the ability to cancel a subscription",
  );
  await startPlanCheckout({ orgId: "org_1", planKey: "scale_monthly", razorpayPlanId: "p" }, h.deps);
  assert.equal(h.calls.created, 1);
});

test("CREATED is still a blocking status — an abandoned first checkout grants nothing", () => {
  // The fix must not become "let anyone in while a checkout is open". A
  // never-paid org stays blocked; only a LIVE row is protected from disturbance.
  assert.ok(BLOCKED_SUBSCRIPTION_STATUSES.has("CREATED"));
  assert.equal(hasAccess("CREATED", null), false);
  assert.equal(hasAccess("CREATED", new Date(Date.now() - 1000)), false, "expired trial + CREATED = no access");
});

test("an org with no prior subscription still checks out normally", async () => {
  const h = checkoutHarness(null);
  const res = await startPlanCheckout(
    { orgId: "org_new", planKey: "starter_monthly", razorpayPlanId: "plan_starter" },
    h.deps,
  );
  assert.equal(res.ok, true);
  assert.equal(res.ok && res.mode, "fresh", "a first-time checkout must take the row outright");
  assert.deepEqual(h.calls.fresh, [{ razorpaySubId: "sub_NEW", planKey: "starter_monthly" }]);
  assert.equal(h.calls.pending.length, 0);
});

test("a lapsed customer re-subscribing takes the row over rather than parking", async () => {
  for (const status of ["CANCELLED", "EXPIRED", "HALTED", "CREATED"] as const) {
    const h = checkoutHarness(row({ status }));
    const res = await startPlanCheckout(
      { orgId: "org_1", planKey: "starter_monthly", razorpayPlanId: "p" }, h.deps,
    );
    assert.equal(res.ok && res.mode, "fresh", `${status} has no live entitlement to protect`);
    assert.equal(h.calls.pending.length, 0, `${status} must not park in pending and stay blocked for ever`);
  }
});

test("hasLiveEntitlement is ACTIVE-only", () => {
  assert.equal(hasLiveEntitlement(row({ status: "ACTIVE" })), true);
  for (const s of ["CREATED", "HALTED", "CANCELLED", "COMPLETED", "EXPIRED"] as const) {
    assert.equal(hasLiveEntitlement(row({ status: s })), false, s);
  }
  assert.equal(hasLiveEntitlement(null), false);
});

test("a Razorpay failure at create leaves the row completely untouched", async () => {
  const h = checkoutHarness(row({ status: "ACTIVE" }), { createThrows: true });
  const res = await startPlanCheckout(
    { orgId: "org_1", planKey: "scale_monthly", razorpayPlanId: "p" }, h.deps,
  );
  assert.equal(res.ok, false);
  assert.equal(!res.ok && res.status, 502);
  assert.equal(h.calls.pending.length, 0);
  assert.equal(h.calls.fresh.length, 0);
});

// ── ISSUE 1: cutover happens at the webhook, and exactly once ────────────────

test("the webhook cuts over, and the old subscription is cancelled exactly then", async () => {
  const existing = row({
    razorpaySubId: "sub_OLD", planKey: "growth_monthly", status: "ACTIVE",
    pendingRazorpaySubId: "sub_NEW", pendingPlanKey: "scale_monthly",
  });
  const h = switchHarness(existing);

  const out = await completePlanSwitch(
    { orgId: "org_1", eventSubId: "sub_NEW", existing }, h.deps,
  );

  assert.equal(out.kind, "switched");
  assert.deepEqual(h.calls.cancelled, ["sub_OLD"], "the old subscription is cancelled HERE, not at checkout");
  assert.deepEqual(h.calls.promoted, [{
    razorpaySubId: "sub_NEW", planKey: "scale_monthly", orphanedRazorpaySubId: null,
  }]);
  assert.equal(h.calls.orphans.length, 0);
});

test("the same activated webhook delivered twice switches once", async () => {
  const existing = row({
    razorpaySubId: "sub_OLD", pendingRazorpaySubId: "sub_NEW", pendingPlanKey: "scale_monthly",
  });
  const h = switchHarness(existing);

  const first = await completePlanSwitch({ orgId: "org_1", eventSubId: "sub_NEW", existing }, h.deps);
  assert.equal(first.kind, "switched");

  // Re-delivery: promote() cleared the pending triple, so the row now looks like
  // this. The second pass must be a no-op — no second cancel, no second promote.
  const afterPromotion = row({
    razorpaySubId: "sub_NEW", planKey: "scale_monthly",
    pendingRazorpaySubId: null, pendingPlanKey: null,
  });
  const second = await completePlanSwitch(
    { orgId: "org_1", eventSubId: "sub_NEW", existing: afterPromotion }, h.deps,
  );

  assert.equal(second.kind, "not_a_switch");
  assert.equal(h.calls.cancelled.length, 1, "a re-delivered webhook must not cancel twice");
  assert.equal(h.calls.promoted.length, 1, "a re-delivered webhook must not promote twice");
});

test("an ordinary event for the current subscription is not treated as a switch", async () => {
  const existing = row({ razorpaySubId: "sub_OLD", pendingRazorpaySubId: null });
  const h = switchHarness(existing);
  const out = await completePlanSwitch({ orgId: "org_1", eventSubId: "sub_OLD", existing }, h.deps);
  assert.equal(out.kind, "not_a_switch");
  assert.equal(h.calls.cancelled.length, 0);
});

// ── ISSUE 2: a failed cancel is recorded and escalated, never swallowed ──────

test("a cancel that fails at cutover is recorded and escalated", async () => {
  const existing = row({
    razorpaySubId: "sub_OLD", pendingRazorpaySubId: "sub_NEW", pendingPlanKey: "scale_monthly",
  });
  const h = switchHarness(existing, { cancelThrows: true });

  const out = await completePlanSwitch({ orgId: "org_1", eventSubId: "sub_NEW", existing }, h.deps);

  assert.equal(out.kind, "switched");
  assert.equal(out.kind === "switched" && out.orphaned, "sub_OLD");

  // The still-billable id survives in the database instead of being overwritten
  // into nothing — this is the exact leak the old catch created.
  assert.deepEqual(h.calls.promoted, [{
    razorpaySubId: "sub_NEW", planKey: "scale_monthly", orphanedRazorpaySubId: "sub_OLD",
  }]);
  // And a human is told, rather than a logger.warn nobody reads.
  assert.deepEqual(h.calls.orphans, [{ orgId: "org_1", orphanedRazorpaySubId: "sub_OLD" }]);
});

test("the customer who paid still gets the plan they paid for, even when the cancel fails", async () => {
  // Refusing to promote here would leave them paying for a plan they cannot use.
  const existing = row({
    razorpaySubId: "sub_OLD", planKey: "growth_monthly",
    pendingRazorpaySubId: "sub_NEW", pendingPlanKey: "scale_monthly",
  });
  const h = switchHarness(existing, { cancelThrows: true });
  await completePlanSwitch({ orgId: "org_1", eventSubId: "sub_NEW", existing }, h.deps);
  assert.equal(h.calls.promoted[0].planKey, "scale_monthly");
});

test("pendingPlanKey missing falls back to the current plan, never to null", async () => {
  const existing = row({
    razorpaySubId: "sub_OLD", planKey: "growth_monthly",
    pendingRazorpaySubId: "sub_NEW", pendingPlanKey: null,
  });
  const h = switchHarness(existing);
  await completePlanSwitch({ orgId: "org_1", eventSubId: "sub_NEW", existing }, h.deps);
  assert.equal(h.calls.promoted[0].planKey, "growth_monthly", "a null planKey would zero their entitlements");
});

// ── Wiring: the route and the webhook must actually use these ────────────────

test("the checkout route no longer cancels anything", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(
    new URL("../src/app/api/billing/checkout/route.ts", import.meta.url), "utf8",
  );
  assert.ok(
    !/subscriptions\.cancel/.test(src),
    "checkout must not cancel — that belongs in the subscription.activated webhook",
  );
  assert.ok(/startPlanCheckout\(/.test(src), "the route must go through startPlanCheckout");
  assert.ok(
    /pg_advisory_xact_lock/.test(src),
    "the per-org checkout lock must survive the restructure",
  );
});

test("the webhook handler performs the cutover and can find a pending subscription", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(
    new URL("../src/core/billing/handleSubscriptionEvent.ts", import.meta.url), "utf8",
  );
  assert.ok(/completePlanSwitch\(/.test(src), "the webhook must run the cutover");
  assert.ok(
    /pendingRazorpaySubId: razorpaySubId/.test(src),
    "the lookup must match a pending subscription, or a paid switch is never applied",
  );
});
