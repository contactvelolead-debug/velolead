/**
 * A lead that exists but has no queued job must be recovered, not returned as a
 * happy duplicate.
 *
 * The gap: Lead + INGESTED commit in one transaction, the job is enqueued after.
 * If boss.send throws, the row is committed with no job; the caller 500s, the
 * provider retries, and the retry hits a dedup path. Returning "duplicate" there
 * left the lead at INGESTED for ever — captured, visible, never answered.
 *
 * This file used to re-declare the decision as a one-line local helper and
 * assert against that, so it could not fail however ensureQueued behaved. It now
 * drives the REAL ensureQueued with injected fakes — no database, no queue.
 */
import { retryableStart } from "@/queue/retryableStart";
import { extractEnquiry, mergeEnquiry } from "@/core/leads/rankLeads";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ensureQueued, type EnsureQueuedDeps } from "@/core/leads/ensureQueued";

/** A fake event store + queue that records what the real function did to it. */
function harness(existingEvents: { type: string }[], sendImpl?: () => Promise<string | null>) {
  const sent: Array<{ name: string; data: unknown }> = [];
  const created: Array<Record<string, unknown>> = [];
  const queries: unknown[] = [];

  const deps: EnsureQueuedDeps = {
    events: {
      async findFirst(args) {
        queries.push(args);
        const where = (args as { where: { type: string } }).where;
        const hit = existingEvents.find((e) => e.type === where.type);
        return hit ? { id: "ev_" + hit.type } : null;
      },
      async create(args) {
        created.push((args as { data: Record<string, unknown> }).data);
        return {};
      },
    },
    send: async (name, data) => {
      if (sendImpl) return sendImpl();
      sent.push({ name, data });
      return "job_1";
    },
    ready: Promise.resolve(),
  };
  return { deps, sent, created, queries };
}

test("a lead stuck at INGESTED with no job is recovered", async () => {
  const h = harness([{ type: "INGESTED" }]);
  await ensureQueued("lead_1", "org_1", h.deps);

  assert.equal(h.sent.length, 1, "a handle-new-lead job must be enqueued");
  assert.equal(h.sent[0].name, "handle-new-lead");
  assert.deepEqual(h.sent[0].data, { leadId: "lead_1" });
  assert.equal(h.created.length, 1, "a JOB_QUEUED event must be written");
  assert.equal(h.created[0].type, "JOB_QUEUED");
  assert.equal(h.created[0].orgId, "org_1");
  assert.deepEqual(h.created[0].meta, { job: "handle-new-lead", recovered: true });
});

test("an ordinary duplicate is left alone — never processed twice", async () => {
  const h = harness([{ type: "INGESTED" }, { type: "JOB_QUEUED" }]);
  await ensureQueued("lead_1", "org_1", h.deps);

  assert.equal(h.sent.length, 0, "an already-queued lead must NOT be re-enqueued");
  assert.equal(h.created.length, 0);
});

test("a lead already far down the pipeline is left alone", async () => {
  const h = harness([
    { type: "INGESTED" }, { type: "JOB_QUEUED" }, { type: "REACHABILITY_CHECKED" },
    { type: "RESPONSE_SENT" }, { type: "CLASSIFIED" },
  ]);
  await ensureQueued("lead_1", "org_1", h.deps);
  assert.equal(h.sent.length, 0);
});

test("a lead with events but no JOB_QUEUED still recovers", async () => {
  // Defensive: some other write landed first, the enqueue still did not.
  const h = harness([{ type: "INGESTED" }, { type: "LEAD_ASSIGNED" }]);
  await ensureQueued("lead_1", "org_1", h.deps);
  assert.equal(h.sent.length, 1);
});

test("it looks for JOB_QUEUED specifically, scoped to this lead", async () => {
  const h = harness([{ type: "INGESTED" }]);
  await ensureQueued("lead_42", "org_1", h.deps);
  assert.deepEqual(
    (h.queries[0] as { where: unknown }).where,
    { leadId: "lead_42", type: "JOB_QUEUED" },
    "a broader or narrower filter changes which leads get recovered",
  );
});

test("a failed re-enqueue throws so the provider retries, and shows on the lead", async () => {
  const h = harness([{ type: "INGESTED" }], async () => {
    throw new Error("pg-boss is restarting");
  });
  await assert.rejects(
    () => ensureQueued("lead_1", "org_1", h.deps),
    "answering 200 here means the provider never redelivers and the lead is never messaged",
  );
  assert.equal(h.created.length, 1);
  assert.equal(h.created[0].type, "FAILED", "no JOB_QUEUED event when the send failed");
  assert.equal((h.created[0].meta as { reason: string }).reason, "enqueue_failed");
});

// ── A queue that failed to start recovers without a restart ────────────────

test("a failed start is tried again by the next caller, and then stays started", async () => {
  let calls = 0;
  let down = true;
  const ready = retryableStart(async () => {
    calls += 1;
    if (down) throw new Error("ECONNREFUSED");
  });
  await assert.rejects(async () => { await ready; }, "callers fail fast during an outage");

  down = false;
  await ready;
  const afterRecovery = calls;
  await ready;
  assert.equal(calls, afterRecovery, "once started, it is free");
});

test("callers during a start share it", async () => {
  let calls = 0;
  const ready = retryableStart(async () => { calls += 1; });
  await Promise.all([Promise.resolve(ready), Promise.resolve(ready)]);
  assert.equal(calls, 1);
});

// ── A second enquiry from the same phone keeps its words ───────────────────

test("a later enquiry is added to what the owner already sees", () => {
  const merged = mergeEnquiry({ message: "2BHK chahiye", channel: "web" }, "3BHK bhi dikhao");
  assert.equal(extractEnquiry(merged), "2BHK chahiye\n\nLater enquiry: 3BHK bhi dikhao");
  assert.equal(merged?.channel, "web", "the rest of the payload is kept");
});

test("a lead with no earlier text simply gets this one", () => {
  assert.equal(extractEnquiry(mergeEnquiry({}, "rate?")), "rate?");
  assert.equal(extractEnquiry(mergeEnquiry(null, "rate?")), "rate?");
});

test("the same text delivered again is not stacked up", () => {
  assert.equal(mergeEnquiry({ message: "rate?" }, "rate?"), null);
  assert.equal(mergeEnquiry({ message: "rate?" }, "   "), null);
});

test("a stream of enquiries cannot grow without limit", () => {
  const merged = mergeEnquiry({ message: "a".repeat(5000) }, "b");
  assert.equal(String(merged?.message).length, 4000);
});
