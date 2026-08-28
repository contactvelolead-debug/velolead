/**
 * A lead that exists but has no queued job must be recovered, not returned as a
 * happy duplicate.
 *
 * The gap: Lead + INGESTED commit in one transaction, the job is enqueued after.
 * If boss.send throws, the row is committed with no job; the caller 500s, the
 * provider retries, and the retry hits a dedup path. Returning "duplicate" there
 * left the lead at INGESTED for ever — captured, visible, never answered.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

// The decision under test, extracted: enqueue only when no JOB_QUEUED exists.
function needsRecovery(events: { type: string }[]): boolean {
  return !events.some((e) => e.type === "JOB_QUEUED");
}

test("a lead stuck at INGESTED with no job is recovered", () => {
  assert.equal(needsRecovery([{ type: "INGESTED" }]), true);
});

test("an ordinary duplicate is left alone — never processed twice", () => {
  assert.equal(needsRecovery([{ type: "INGESTED" }, { type: "JOB_QUEUED" }]), false);
});

test("a lead already far down the pipeline is left alone", () => {
  assert.equal(
    needsRecovery([
      { type: "INGESTED" }, { type: "JOB_QUEUED" }, { type: "REACHABILITY_CHECKED" },
      { type: "RESPONSE_SENT" }, { type: "CLASSIFIED" },
    ]),
    false,
  );
});

test("a lead with events but no JOB_QUEUED still recovers", () => {
  // Defensive: some other write landed first, the enqueue still did not.
  assert.equal(needsRecovery([{ type: "INGESTED" }, { type: "LEAD_ASSIGNED" }]), true);
});
