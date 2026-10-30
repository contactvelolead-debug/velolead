/**
 * A paying customer must never be locked out because a webhook is missing.
 *
 * Drives the real syncSubscriptionFromRazorpay() with injected fakes — no
 * network, no database. The pull activates ONLY what Razorpay says is paid,
 * applies it through the webhook's own handler, and never cancels or downgrades.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  syncSubscriptionFromRazorpay,
  pullEventId,
  PENDING_GRACE_MINUTES,
  type SyncDeps,
  type LocalSubscription,
  type RazorpaySubscriptionEntity,
} from "../src/core/billing/syncSubscriptionFromRazorpay";

const NOW = new Date("2026-10-30T10:00:00.000Z");

function entity(over: Partial<RazorpaySubscriptionEntity> = {}): RazorpaySubscriptionEntity {
  return {
    id: "sub_NEW", plan_id: "plan_X", status: "active",
    current_start: 1_761_800_000, current_end: 1_764_400_000,
    notes: { orgId: "org_1", planKey: "agency3_monthly" },
    ...over,
  };
}

function harness(row: LocalSubscription | null, remote: Record<string, RazorpaySubscriptionEntity | null>) {
  const applied: Array<{ payload: Parameters<SyncDeps["applyEvent"]>[0]; eventId: string }> = [];
  const claimed = new Set<string>();
  const released: string[] = [];
  const fetched: string[] = [];
  let failApply = false;
  const deps: SyncDeps = {
    isConfigured: () => true,
    findSubscription: async () => row,
    fetchRazorpaySubscription: async (id) => { fetched.push(id); return remote[id] ?? null; },
    claimEvent: async (id) => { if (claimed.has(id)) return false; claimed.add(id); return true; },
    releaseEvent: async (id) => { claimed.delete(id); released.push(id); },
    applyEvent: async (payload, eventId) => {
      if (failApply) throw new Error("db down");
      applied.push({ payload, eventId });
    },
    now: () => NOW,
  };
  return { deps, applied, claimed, released, fetched, failNextApply: () => { failApply = true; } };
}

const freshRow: LocalSubscription = {
  orgId: "org_1", razorpaySubId: "sub_NEW", status: "CREATED", pendingRazorpaySubId: null, pendingStartedAt: null,
};

// ── The lockout case ─────────────────────────────────────────────────────────

test("a first purchase Razorpay reports paid is applied as subscription.activated", async () => {
  const h = harness(freshRow, { sub_NEW: entity() });
  const r = await syncSubscriptionFromRazorpay("org_1", h.deps);

  assert.equal(r.kind, "activated");
  assert.equal(h.applied.length, 1);
  assert.equal(h.applied[0].payload.event, "subscription.activated", "the webhook's own ACTIVE transition");
  assert.equal(h.applied[0].payload.payload.subscription?.entity.id, "sub_NEW");
  assert.equal(h.applied[0].eventId, pullEventId("sub_NEW", 1_761_800_000));
});

test("a pending plan change past the grace period is pulled and applied", async () => {
  const row: LocalSubscription = {
    orgId: "org_1", razorpaySubId: "sub_OLD", status: "ACTIVE",
    pendingRazorpaySubId: "sub_NEW",
    pendingStartedAt: new Date(NOW.getTime() - (PENDING_GRACE_MINUTES + 1) * 60_000),
  };
  const h = harness(row, { sub_NEW: entity() });
  const r = await syncSubscriptionFromRazorpay("org_1", h.deps);
  assert.equal(r.kind, "activated");
  assert.equal(h.applied[0].payload.payload.subscription?.entity.id, "sub_NEW", "pending is the candidate, not the live one");
});

test("a pending plan change inside the grace period is left to the webhook — nothing fetched", async () => {
  const row: LocalSubscription = {
    orgId: "org_1", razorpaySubId: "sub_OLD", status: "ACTIVE",
    pendingRazorpaySubId: "sub_NEW", pendingStartedAt: new Date(NOW.getTime() - 60_000),
  };
  const h = harness(row, { sub_NEW: entity() });
  const r = await syncSubscriptionFromRazorpay("org_1", h.deps);
  assert.equal(r.kind, "pending_grace");
  assert.equal(h.fetched.length, 0);
  assert.equal(h.applied.length, 0);
});

// ── Nothing changes when it is not paid ──────────────────────────────────────

test("nothing is applied unless Razorpay says 'active'", async () => {
  for (const status of ["created", "authenticated", "pending", "halted", "cancelled", "completed", "expired", "paused"]) {
    const h = harness(freshRow, { sub_NEW: entity({ status }) });
    const r = await syncSubscriptionFromRazorpay("org_1", h.deps);
    assert.equal(r.kind, "not_paid", status);
    assert.equal(h.applied.length, 0, `${status} must not change our row`);
    assert.equal(h.claimed.size, 0, `${status} must not burn the pull id`);
  }
});

test("a subscription Razorpay cannot find is reported as not paid, not activated", async () => {
  const h = harness(freshRow, {});
  const r = await syncSubscriptionFromRazorpay("org_1", h.deps);
  assert.deepEqual(r, { kind: "not_paid", razorpaySubId: "sub_NEW", razorpayStatus: "not_found" });
  assert.equal(h.applied.length, 0);
});

test("an already ACTIVE row with nothing pending makes no call to Razorpay at all", async () => {
  const h = harness({ ...freshRow, status: "ACTIVE" }, { sub_NEW: entity() });
  const r = await syncSubscriptionFromRazorpay("org_1", h.deps);
  assert.equal(r.kind, "already_active");
  assert.equal(h.fetched.length, 0);
});

test("no subscription row, or billing not configured, is a clean no-op", async () => {
  assert.equal((await syncSubscriptionFromRazorpay("org_1", harness(null, {}).deps)).kind, "no_subscription");
  const off = harness(freshRow, { sub_NEW: entity() });
  off.deps.isConfigured = () => false;
  assert.equal((await syncSubscriptionFromRazorpay("org_1", off.deps)).kind, "not_configured");
  assert.equal(off.fetched.length, 0);
});

// ── Activate only — never cancel or downgrade ────────────────────────────────

test("the pull path only ever emits subscription.activated — never a cancel, halt or downgrade", async () => {
  const s = readFileSync("src/core/billing/syncSubscriptionFromRazorpay.ts", "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
  const events = s.match(/"subscription\.[a-z]+"/g) ?? [];
  assert.deepEqual(Array.from(new Set(events)), ['"subscription.activated"'], "the only event this path can apply");
  assert.ok(!/subscriptions\.cancel|status:\s*"(CANCELLED|HALTED|EXPIRED|COMPLETED)"/.test(s), "no cancel and no terminal status written here");
});

// ── planKey from Razorpay, not from input ────────────────────────────────────

test("planKey travels inside Razorpay's own notes — the function accepts no plan input", async () => {
  const h = harness(freshRow, { sub_NEW: entity({ notes: { orgId: "org_1", planKey: "scale_monthly" } }) });
  const r = await syncSubscriptionFromRazorpay("org_1", h.deps);
  assert.equal(r.kind === "activated" && r.planKey, "scale_monthly");
  assert.equal(h.applied[0].payload.payload.subscription?.entity.notes.planKey, "scale_monthly",
    "handleSubscriptionEvent reads planKey from entity.notes, which came from Razorpay");
  assert.equal(syncSubscriptionFromRazorpay.length, 1, "signature is (orgId, deps?) — no planKey parameter exists");
});

test("a subscription whose notes name a DIFFERENT org is refused", async () => {
  const h = harness(freshRow, { sub_NEW: entity({ notes: { orgId: "org_OTHER", planKey: "agency10_monthly" } }) });
  const r = await syncSubscriptionFromRazorpay("org_1", h.deps);
  assert.equal(r.kind, "org_mismatch");
  assert.equal(h.applied.length, 0);
});

// ── Idempotency, and the real webhook afterwards ─────────────────────────────

test("repeated pulls apply once — a refreshing customer cannot double-apply", async () => {
  const h = harness(freshRow, { sub_NEW: entity() });
  await syncSubscriptionFromRazorpay("org_1", h.deps);
  const again = await syncSubscriptionFromRazorpay("org_1", h.deps);
  assert.equal(again.kind, "already_applied");
  assert.equal(h.applied.length, 1);
});

test("a NEW paid billing period can be activated again — halted, recovered, webhook missing", async () => {
  // Period 1 activated by a pull.
  const h = harness(freshRow, { sub_NEW: entity({ current_start: 1_761_800_000 }) });
  assert.equal((await syncSubscriptionFromRazorpay("org_1", h.deps)).kind, "activated");

  // A charge fails (row goes HALTED via webhook), then Razorpay retries it and
  // succeeds — a new period — but that "charged" webhook never arrives.
  const recovered = harness({ ...freshRow, status: "HALTED" }, { sub_NEW: entity({ current_start: 1_764_400_000 }) });
  for (const id of Array.from(h.claimed)) recovered.claimed.add(id); // same ProcessedWebhookEvent table
  const r = await syncSubscriptionFromRazorpay("org_1", recovered.deps);
  assert.equal(r.kind, "activated", "the new period is not blocked by the old period's claim");
  assert.equal(recovered.applied[0].eventId, pullEventId("sub_NEW", 1_764_400_000));

  // …and within one period it still applies only once.
  assert.equal(pullEventId("sub_NEW", 1_764_400_000), pullEventId("sub_NEW", 1_764_400_000));
  assert.notEqual(pullEventId("sub_NEW", 1_761_800_000), pullEventId("sub_NEW", 1_764_400_000));
});

test("a failed apply releases the claim, so the next pull can still activate", async () => {
  const h = harness(freshRow, { sub_NEW: entity() });
  h.failNextApply();
  await assert.rejects(syncSubscriptionFromRazorpay("org_1", h.deps), /db down/);
  assert.deepEqual(h.released, [pullEventId("sub_NEW", 1_761_800_000)]);
  assert.equal(h.claimed.size, 0);
});

test("a real webhook after a pull is still processed, and cannot run the cutover twice", () => {
  // The pull's id can never collide with a Razorpay event id, so the webhook
  // route's own idempotency row is not pre-empted and the event is applied…
  assert.match(pullEventId("sub_NEW", 1_761_800_000), /^pull:/);
  // …and applying it again is harmless: the cutover (the only step that cancels
  // anything) runs only while pendingRazorpaySubId equals the event's id, and the
  // first application cleared it.
  const h = readFileSync("src/core/billing/handleSubscriptionEvent.ts", "utf8");
  assert.match(h, /newStatus === "ACTIVE" && subscription\.pendingRazorpaySubId === razorpaySubId/);
  assert.match(h, /pendingRazorpaySubId:\s+null/, "the cutover clears the pending id");
  // Agency promotion is one-way (STANDARD → AGENCY), so a second ACTIVE is a no-op there too.
  assert.match(h, /where: \{ id: subscription\.orgId, type: "STANDARD" \}/);
});
