/**
 * Proves the rate limiter is now GLOBAL (Postgres-backed), not per-process:
 *   1. Two separate PrismaClients (modelling two web instances) sharing the DB
 *      enforce a single combined limit.
 *   2. pruneRateLimits removes expired windows and keeps fresh ones.
 * Requires DATABASE_URL.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { rateLimit } from "@/lib/rateLimit";
import { pruneRateLimits } from "@/core/maintenance/pruneEvents";
import { db } from "@/db/prisma";

test("rateLimit: two instances sharing the DB enforce one combined limit", async () => {
  const KEY = `test:${randomUUID()}`;
  const LIMIT = 30;
  const WINDOW = 3600; // large window so every call lands in one bucket (no minute-boundary flake)

  const c1 = new PrismaClient(); // "instance 1"
  const c2 = new PrismaClient(); // "instance 2"

  try {
    const results = [];
    for (let i = 0; i < LIMIT; i++) {
      const client = i % 2 === 0 ? c1 : c2; // alternate between the two instances
      results.push(await rateLimit(KEY, LIMIT, WINDOW, client));
    }

    assert.equal(results.every((r) => r.ok), true, "first 30 combined requests are allowed");
    assert.equal(results[results.length - 1].remaining, 0, "limit is exhausted at exactly 30");

    // 31st and 32nd requests, on EITHER instance, are blocked → shared global limit.
    const over1 = await rateLimit(KEY, LIMIT, WINDOW, c1);
    const over2 = await rateLimit(KEY, LIMIT, WINDOW, c2);
    assert.equal(over1.ok, false, "31st request (instance 1) is blocked");
    assert.equal(over2.ok, false, "32nd request (instance 2) is also blocked — combined limit");
    assert.ok(over1.retryAfter > 0, "retryAfter is set when blocked");
  } finally {
    await c1.rateLimit.deleteMany({ where: { key: KEY } });
    await Promise.allSettled([c1.$disconnect(), c2.$disconnect()]);
  }
});

test("pruneRateLimits removes expired windows and keeps fresh ones", async () => {
  const oldKey = `test-old:${randomUUID()}`;
  const freshKey = `test-fresh:${randomUUID()}`;
  const oldWindow = new Date(Date.now() - 2 * 60 * 60 * 1000);          // 2h ago → expired (>1h retention)
  const freshWindow = new Date(Math.floor(Date.now() / 60000) * 60000); // current minute window

  try {
    await db.rateLimit.create({ data: { key: oldKey, windowStart: oldWindow, count: 5 } });
    await db.rateLimit.create({ data: { key: freshKey, windowStart: freshWindow, count: 5 } });

    await pruneRateLimits();

    assert.equal(await db.rateLimit.findFirst({ where: { key: oldKey } }), null, "expired window pruned");
    assert.ok(await db.rateLimit.findFirst({ where: { key: freshKey } }), "fresh window kept");
  } finally {
    await db.rateLimit.deleteMany({ where: { key: { in: [oldKey, freshKey] } } });
    await db.$disconnect();
  }
});
