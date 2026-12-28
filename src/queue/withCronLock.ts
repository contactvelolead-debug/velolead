import type { PrismaClient } from "@prisma/client";
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";

/**
 * Postgres advisory-lock guard for scheduled (cron) work, so the same tick
 * cannot double-execute when MORE THAN ONE worker instance is running.
 *
 * Why this exists even though pg-boss already single-fires schedules:
 *   pg-boss v9 debounces the cron check (sendDebounced, 60s) and sends due jobs
 *   with a singletonKey, so normally only one job row is created per tick and
 *   only one worker runs it (FOR UPDATE SKIP LOCKED). This guard is a cheap,
 *   version-independent backstop that makes single-fire an explicit guarantee of
 *   OUR code rather than an implementation detail of the queue.
 *
 * Implementation notes:
 *   - pg_try_advisory_xact_lock is TRANSACTION-scoped: it auto-releases on commit
 *     or rollback, so there is no manual unlock and no connection-pinning leak
 *     (a plain session lock would need the exact same pooled connection to
 *     release — fragile under Prisma's pool).
 *   - The body runs while the lock is held; it uses the normal connection pool.
 *     The outer transaction holds NO row locks and does NO writes — it only owns
 *     the advisory lock — so it cannot block or bloat anything.
 *   - Suited to low-frequency cron only (default 5-min budget). Not for hot paths.
 *
 * Returns true if this instance ran the work, false if another instance held the
 * lock and it was skipped.
 */
export async function withCronLock(
  lockKey: number,
  label: string,
  fn: () => Promise<void>,
  timeoutMs = 5 * 60 * 1000,
  client: PrismaClient = db, // override only in tests (separate connection)
): Promise<boolean> {
  return client.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(${lockKey}::bigint) AS locked
      `;
      if (!rows[0]?.locked) {
        logger.info({ cron: label, lockKey }, "cron: another worker holds the lock — skipping this tick");
        return false;
      }
      await fn();
      return true;
    },
    { timeout: timeoutMs, maxWait: 10_000 },
  );
}

/**
 * Stable advisory-lock keys, one per cron job. Arbitrary app-specific integers;
 * they only need to be unique among Velolead's advisory locks.
 */
export const CRON_LOCK = {
  POLL_INDIAMART: 48_0001,
  PRUNE_EVENTS:   48_0002,
  WARM_DIGEST:    48_0003,
  DAILY_AGENDA:   48_0004,
  RECONCILE_BILLING: 48_0005,
  POLL_META_TEMPLATES: 48_0006,
} as const;

/**
 * Namespace for the per-slot booking locks. Those use the TWO-INT form of
 * pg_try_advisory_xact_lock, so they occupy a different key space entirely and
 * can never collide with the single-bigint CRON_LOCK keys above.
 */
export const BOOKING_LOCK_NAMESPACE = 48_1001;

/**
 * Namespace for per-org QUOTA locks — client slots and team seats.
 *
 * Both are enforced by counting rows and then inserting, which two requests can
 * interleave: an impatient double-click on "Add client" hands an agency a slot it
 * did not buy, and slots are the agency pricing unit, so that is revenue given
 * away. A count cannot be expressed as a unique index, so the check and the
 * insert are serialised per org instead — the same pg_try_advisory_xact_lock
 * pattern the booking confirm already uses.
 */
export const QUOTA_LOCK_NAMESPACE = 48_1002;

/** Stable 32-bit key for one org's quota lock. */
export function orgQuotaLockKey(orgId: string): number {
  let h = 5381;
  for (let i = 0; i < orgId.length; i++) h = ((h << 5) + h + orgId.charCodeAt(i)) | 0; // djb2, int32
  return h;
}

/**
 * Stable 32-bit key for one (orgId, slot) pair. Only needs to be deterministic
 * and well-spread — a collision costs one serialised confirm, never a wrong one,
 * because the capacity re-count inside the lock is what actually decides.
 */
export function bookingSlotLockKey(orgId: string, slotIso: string): number {
  const s = `${orgId}|${slotIso}`;
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; // djb2, int32
  return h;
}
