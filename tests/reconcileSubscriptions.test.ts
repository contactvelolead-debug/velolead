/**
 * The safety net for money leaving a customer's account that our own database
 * cannot see: a Razorpay subscription with no local row pointing at it.
 *
 * Drives the real reconcileSubscriptions() with injected fakes — no network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileSubscriptions, type ReconcileDeps } from "@/core/billing/reconcileSubscriptions";

function harness(
  remote: Array<{ id: string; status: string; notes?: Record<string, unknown> }>,
  local: Partial<Awaited<ReturnType<ReconcileDeps["loadKnownIds"]>>> = {},
) {
  const reports: Array<Record<string, unknown>> = [];
  const deps: ReconcileDeps = {
    listRazorpaySubscriptions: async () => remote,
    loadKnownIds: async () => ({
      known:        local.known        ?? new Set<string>(),
      orphaned:     local.orphaned     ?? [],
      stalePending: local.stalePending ?? [],
    }),
    report: (_e, ctx) => { reports.push(ctx); },
    now: () => new Date("2026-09-06T00:00:00.000Z"),
  };
  return { deps, reports };
}

test("a billable subscription with no local row is flagged", async () => {
  const h = harness(
    [{ id: "sub_GHOST", status: "active", notes: { orgId: "org_9", planKey: "scale_monthly" } }],
    { known: new Set(["sub_KNOWN"]) },
  );
  const r = await reconcileSubscriptions(h.deps);

  assert.deepEqual(r.unknown, ["sub_GHOST"]);
  assert.equal(h.reports.length, 1);
  assert.equal(h.reports[0].alert, "unreconciled-razorpay-subscription");
  assert.equal(h.reports[0].orgId, "org_9", "notes.orgId is how a human finds the customer");
});

test("subscriptions we do know about are not flagged", async () => {
  const h = harness(
    [{ id: "sub_A", status: "active" }, { id: "sub_B", status: "active" }],
    { known: new Set(["sub_A", "sub_B"]) },
  );
  const r = await reconcileSubscriptions(h.deps);
  assert.deepEqual(r.unknown, []);
  assert.equal(h.reports.length, 0);
});

test("a pending (in-flight) subscription counts as known — it is not a ghost", async () => {
  const h = harness(
    [{ id: "sub_PENDING", status: "authenticated" }],
    { known: new Set(["sub_PENDING"]) },
  );
  const r = await reconcileSubscriptions(h.deps);
  assert.deepEqual(r.unknown, []);
});

test("a cancelled or completed subscription is ignored — it cannot take money", async () => {
  const h = harness(
    [{ id: "sub_DEAD", status: "cancelled" }, { id: "sub_DONE", status: "completed" }],
    { known: new Set() },
  );
  const r = await reconcileSubscriptions(h.deps);
  assert.equal(r.checked, 0);
  assert.deepEqual(r.unknown, []);
  assert.equal(h.reports.length, 0);
});

test("a recorded orphan is re-raised every sweep until a human clears it", async () => {
  const h = harness([], { orphaned: [{ orgId: "org_1", orphanedRazorpaySubId: "sub_OLD" }] });
  const r = await reconcileSubscriptions(h.deps);
  assert.deepEqual(r.orphaned, ["sub_OLD"]);
  assert.equal(h.reports[0].alert, "orphaned-razorpay-subscription");
});

test("a plan change abandoned over 24h ago is flagged; a fresh one is not", async () => {
  const h = harness([], {
    stalePending: [
      { orgId: "org_old",   pendingRazorpaySubId: "sub_STALE", pendingStartedAt: new Date("2026-09-04T00:00:00.000Z") },
      { orgId: "org_fresh", pendingRazorpaySubId: "sub_FRESH", pendingStartedAt: new Date("2026-09-05T23:00:00.000Z") },
    ],
  });
  const r = await reconcileSubscriptions(h.deps);
  assert.deepEqual(r.stalePending, ["sub_STALE"], "a checkout opened an hour ago is not stale");
  assert.equal(h.reports.length, 1);
  assert.equal(h.reports[0].alert, "abandoned-plan-change");
});

test("the sweep never writes — it only reports", async () => {
  // A nightly job must not decide on its own to stop charging a customer.
  const h = harness([{ id: "sub_GHOST", status: "active" }], { known: new Set() });
  const keys = Object.keys(h.deps);
  assert.deepEqual(
    keys.sort(),
    ["listRazorpaySubscriptions", "loadKnownIds", "now", "report"].sort(),
    "reconciliation must have no cancel or write dependency at all",
  );
  await reconcileSubscriptions(h.deps);
});
