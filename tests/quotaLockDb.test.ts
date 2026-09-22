/**
 * The quota lock, against a REAL database.
 *
 * Adding a client business, inviting a teammate and starting a checkout all
 * serialise on `SELECT pg_advisory_xact_lock(...)`. That statement returns void,
 * and Prisma's $queryRaw cannot deserialise a void column — it threw "Failed to
 * deserialize column of type 'void'", so all three answered 500. Every unit test
 * passed throughout: quotaLock.test.ts only checks how the key is derived, and
 * nothing executed the statement.
 *
 * This runs it for real (npm run test:integration) and rolls back.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { db } from "@/db/prisma";
import { QUOTA_LOCK_NAMESPACE, orgQuotaLockKey } from "@/queue/withCronLock";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("the quota lock actually executes against Postgres", async () => {
  const key = orgQuotaLockKey("org_quota_lock_smoke_test");
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${QUOTA_LOCK_NAMESPACE}::int, ${key}::int)`;
    // Taking it twice in the same transaction is allowed (it is re-entrant) and
    // proves the statement ran rather than silently doing nothing.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${QUOTA_LOCK_NAMESPACE}::int, ${key}::int)`;
  });
});

test("$queryRaw on the void lock is what used to fail — keep it out of the code", async () => {
  const key = orgQuotaLockKey("org_quota_lock_smoke_test");
  await assert.rejects(
    () => db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${QUOTA_LOCK_NAMESPACE}::int, ${key}::int)`;
    }),
    /void/i,
    "if this ever stops rejecting, Prisma has changed and the comments can be simplified",
  );

  for (const p of [
    "../src/app/api/agency/clients/route.ts",
    "../src/app/api/billing/checkout/route.ts",
    "../src/app/(dashboard)/salespeople/actions.ts",
  ]) {
    // Match the raw-query CALL itself, not the comment above it (which names the
    // function too — that is what made the first version of this test wrong).
    const calls = Array.from(src(p).matchAll(/\$(executeRaw|queryRaw)`[\s\S]{0,200}?pg_advisory_xact_lock/g));
    assert.ok(calls.length > 0, `${p} should take the quota lock`);
    for (const c of calls) {
      assert.equal(c[1], "executeRaw", `${p} must take the lock with $executeRaw, not $${c[1]}`);
    }
  }
});

test.after(() => db.$disconnect());
