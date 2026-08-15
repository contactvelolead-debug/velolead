/**
 * Proves the cron single-fire guarantee: when two worker instances hit the same
 * cron tick concurrently, the Postgres advisory lock lets exactly ONE run the
 * body and the other skip — so poll-indiamart / prune-events cannot double-execute.
 *
 * Two SEPARATE PrismaClients model the two worker processes (each has its own
 * connection — the production scenario). A gate keeps the first lock held while
 * the second attempts, forcing genuine contention. Requires DATABASE_URL.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { withCronLock } from "@/queue/withCronLock";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("withCronLock: concurrent ticks single-fire (one runs, one skips)", async () => {
  const KEY = 770_001; // test-only key; won't collide with real CRON_LOCK keys
  let runs = 0;

  const c1 = new PrismaClient();
  const c2 = new PrismaClient();

  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });

  try {
    // Worker #1 grabs the lock and holds it (awaits the gate) while it "works".
    const p1 = withCronLock(KEY, "test-cron", async () => { runs++; await gate; }, 30_000, c1);

    // Give #1 time to BEGIN its transaction and acquire the advisory lock.
    await sleep(1_000);

    // Worker #2 attempts the same tick while #1 still holds the lock → must skip.
    const r2 = await withCronLock(KEY, "test-cron", async () => { runs++; }, 30_000, c2);

    release();            // let #1 finish and commit (releasing the lock)
    const r1 = await p1;

    assert.equal(runs, 1, "body must execute exactly once across both instances");
    assert.equal([r1, r2].filter(Boolean).length, 1, "exactly one instance acquired the lock");
    assert.equal([r1, r2].filter((x) => x === false).length, 1, "the other instance skipped");
  } finally {
    release?.(); // ensure #1 can settle even if an assertion threw
    await Promise.allSettled([c1.$disconnect(), c2.$disconnect()]);
  }
});
