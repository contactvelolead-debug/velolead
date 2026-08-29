/**
 * Client slots and team seats are enforced by COUNTING rows and then inserting.
 * Two requests can interleave between those steps — a double-click is enough —
 * so both pass the check and the org ends up one over its plan. A count cannot
 * be a unique index, so the check and the insert are serialised per org with the
 * same advisory-lock pattern the booking confirm uses.
 *
 * Slots are the agency pricing unit, so one given away is revenue, not cosmetics.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  QUOTA_LOCK_NAMESPACE, orgQuotaLockKey,
  BOOKING_LOCK_NAMESPACE, bookingSlotLockKey, CRON_LOCK,
} from "../src/queue/withCronLock";

test("the quota namespace cannot collide with booking or cron keys", () => {
  assert.notEqual(QUOTA_LOCK_NAMESPACE, BOOKING_LOCK_NAMESPACE);
  for (const v of Object.values(CRON_LOCK)) {
    assert.notEqual(QUOTA_LOCK_NAMESPACE, v);
  }
});

test("the key is deterministic — the same org always takes the same lock", () => {
  const a = orgQuotaLockKey("org_abc123");
  assert.equal(a, orgQuotaLockKey("org_abc123"));
});

test("different orgs get different keys, so they never block each other", () => {
  const keys = new Set(
    ["org_a", "org_b", "org_c", "cmsw9n73u0002cn322xxkv3gb", "cmsyly2a60001s3lgqwxbzx0r"]
      .map(orgQuotaLockKey),
  );
  assert.equal(keys.size, 5);
});

test("the key fits a 32-bit int, as pg_advisory_xact_lock(int, int) requires", () => {
  for (const id of ["", "x", "org_" + "y".repeat(200)]) {
    const k = orgQuotaLockKey(id);
    assert.ok(Number.isInteger(k), `${id} → ${k}`);
    assert.ok(k >= -(2 ** 31) && k <= 2 ** 31 - 1, `${id} → ${k} out of int32 range`);
  }
});

test("quota and booking keys stay in separate spaces even for the same org", () => {
  // Both use the two-int form; the namespace is what keeps them apart.
  assert.notEqual(QUOTA_LOCK_NAMESPACE, BOOKING_LOCK_NAMESPACE);
  assert.ok(Number.isInteger(bookingSlotLockKey("org_a", "2026-08-29T05:30:00.000Z")));
});
