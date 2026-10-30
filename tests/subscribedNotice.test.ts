/**
 * /billing?subscribed=1 tells a customer who just paid what actually happened —
 * and runs the pull that activates it — instead of promising activation that a
 * missing webhook would never deliver.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { subscribedNotice } from "../src/core/billing/subscribedNotice";

test("activated, or already active: say the plan is active, no refresh needed", () => {
  for (const r of [{ kind: "activated", razorpaySubId: "s", planKey: "starter_monthly" } as const, null]) {
    const n = subscribedNotice(r, true);
    assert.equal(n.tone, "success");
    assert.match(n.text, /your plan is active/);
    assert.equal(n.showRefresh, false);
  }
});

test("still not active after the pull: 'Payment received — activating your plan', with a refresh", () => {
  for (const r of [null, { kind: "not_configured" } as const, { kind: "no_subscription" } as const,
                   { kind: "already_applied", razorpaySubId: "s" } as const]) {
    const n = subscribedNotice(r, false);
    assert.equal(n.text, "Payment received — activating your plan.");
    assert.equal(n.showRefresh, true);
  }
});

test("Razorpay says the charge failed: said plainly, no false promise", () => {
  for (const status of ["halted", "cancelled", "expired", "completed"]) {
    const n = subscribedNotice({ kind: "not_paid", razorpaySubId: "s", razorpayStatus: status }, false);
    assert.equal(n.tone, "problem");
    assert.match(n.text, new RegExp(`did not go through \\(status: ${status}\\)`));
    assert.ok(!/activating|active\./.test(n.text));
  }
});

test("Razorpay has not confirmed a charge yet: says so, offers a refresh", () => {
  const n = subscribedNotice({ kind: "not_paid", razorpaySubId: "s", razorpayStatus: "authenticated" }, false);
  assert.equal(n.tone, "pending");
  assert.match(n.text, /hasn't confirmed this payment yet \(status: authenticated\)/);
  assert.equal(n.showRefresh, true);
});

test("a plan change still in its grace period: reassures that the current plan keeps working", () => {
  const n = subscribedNotice({ kind: "pending_grace", pendingRazorpaySubId: "s" }, true);
  assert.equal(n.tone, "pending");
  assert.match(n.text, /current plan keeps working/);
});

test("[wiring] /billing runs the pull for the paying org, before reading the row, and never crashes on it", () => {
  const s = readFileSync("src/app/(dashboard)/billing/page.tsx", "utf8");
  const pull = s.indexOf("syncSubscriptionFromRazorpay(billing.billingOrgId)");
  const read = s.indexOf("db.subscription.findUnique(");
  assert.ok(pull > 0 && read > pull, "pull first, so this very render shows the activation");
  assert.match(s, /if \(justSubscribed && !billing\.inherited\) \{\s*try \{/, "only the paying org, inside try");
  assert.match(s, /catch \(err\) \{\s*reportError\(err/, "a Razorpay failure is reported, not thrown at the customer");
  assert.ok(!s.includes("Your subscription activates within a few seconds"), "the unconditional promise is gone");
  assert.match(s, /href="\/billing\?subscribed=1"/, "refresh re-runs the pull");
});
