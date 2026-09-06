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

test("a failed re-enqueue never throws — a duplicate must not become a 500", async () => {
  const h = harness([{ type: "INGESTED" }], async () => {
    throw new Error("pg-boss is restarting");
  });
  await assert.doesNotReject(
    () => ensureQueued("lead_1", "org_1", h.deps),
    "throwing here would stop the caller acknowledging the webhook",
  );
  assert.equal(h.created.length, 0, "no JOB_QUEUED event when the send failed");
});
