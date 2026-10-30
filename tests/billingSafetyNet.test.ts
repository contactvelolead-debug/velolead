/**
 * The nightly half of the paid-but-inactive safety net, and the health flag that
 * makes a missing webhook secret visible.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { activatePaidButInactive, type ActivateDeps } from "../src/core/billing/reconcileSubscriptions";
import { billingHealth } from "../src/core/health/billingHealth";
import type { SyncResult } from "../src/core/billing/syncSubscriptionFromRazorpay";

const code = (p: string) =>
  readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

function harness(results: Record<string, SyncResult | Error>) {
  const reports: Array<Record<string, unknown>> = [];
  const synced: string[] = [];
  const deps: ActivateDeps = {
    listCandidateOrgIds: async () => Object.keys(results),
    sync: async (orgId) => {
      synced.push(orgId);
      const r = results[orgId];
      if (r instanceof Error) throw r;
      return r;
    },
    report: (_e, ctx) => { reports.push(ctx); },
  };
  return { deps, reports, synced };
}

test("the nightly catch-up activates what Razorpay says is paid, and flags that the webhook missed it", async () => {
  const h = harness({
    org_paid:    { kind: "activated", razorpaySubId: "sub_1", planKey: "starter_monthly" },
    org_unpaid:  { kind: "not_paid", razorpaySubId: "sub_2", razorpayStatus: "halted" },
    org_waiting: { kind: "pending_grace", pendingRazorpaySubId: "sub_3" },
  });
  const activated = await activatePaidButInactive(h.deps);
  assert.deepEqual(activated, ["org_paid"]);
  assert.equal(h.reports.length, 1);
  assert.equal(h.reports[0].alert, "activated-without-webhook");
});

test("one org's failure is reported and never stops the sweep", async () => {
  const h = harness({
    org_a: new Error("Razorpay 503"),
    org_b: { kind: "activated", razorpaySubId: "sub_b", planKey: null },
  });
  const activated = await activatePaidButInactive(h.deps);
  assert.deepEqual(h.synced, ["org_a", "org_b"]);
  assert.deepEqual(activated, ["org_b"]);
  assert.ok(h.reports.some((r) => r.alert === "billing-pull-failed" && r.orgId === "org_a"));
});

test("[wiring] the read-only report runs first and stays read-only; the catch-up only activates", () => {
  const s = code("src/core/billing/reconcileSubscriptions.ts");
  const run = s.slice(s.indexOf("export async function runSubscriptionReconciliation"));
  assert.ok(run.indexOf("reconcileSubscriptions(liveReconcileDeps())") < run.indexOf("activatePaidButInactive(liveActivateDeps())"),
    "report first, then activate");
  // The report function itself still writes nothing and cancels nothing.
  const report = s.slice(s.indexOf("export async function reconcileSubscriptions"), s.indexOf("export function liveReconcileDeps"));
  assert.ok(!/\.update\(|\.create\(|\.delete\(|subscriptions\.cancel/.test(report), "reconcileSubscriptions stays read-only");
  // The catch-up goes only through the activate-only pull.
  assert.match(s, /sync:\s+\(orgId\) => syncSubscriptionFromRazorpay\(orgId\)/);
  assert.match(s, /where:\s+\{ OR: \[\{ status: "CREATED" \}, \{ pendingRazorpaySubId: \{ not: null \} \}\] \}/);
});

// ── /api/health ──────────────────────────────────────────────────────────────

test("billingHealth exposes whether the webhook secret is set — and never the secret", () => {
  const secret = "whsec_super_secret_value_123";
  const h = billingHealth(secret);
  assert.deepEqual(h, { webhookSecretConfigured: true });
  assert.ok(!JSON.stringify(h).includes(secret), "the value never reaches the response");
  assert.deepEqual(billingHealth(""), { webhookSecretConfigured: false });
  assert.deepEqual(billingHealth("   "), { webhookSecretConfigured: false });
  assert.deepEqual(billingHealth(undefined), { webhookSecretConfigured: false });
});

test("[wiring] /api/health reports the flag through billingHealth, never the raw env value", () => {
  const s = code("src/app/api/health/route.ts");
  assert.match(s, /billingHealth\(env\.RAZORPAY_WEBHOOK_SECRET\)/);
  // The secret is referenced exactly once — as billingHealth's argument.
  assert.equal(s.split("RAZORPAY_WEBHOOK_SECRET").length - 1, 1);
  assert.match(s, /NextResponse\.json\(\{ status: "ok", db: "ok", worker, billing \}\)/);
});
