/**
 * Equivalence test for the getRepStats Postgres-aggregation rewrite.
 * Same approach as orgStats.equiv: seed known data in a transaction, assert the
 * new SQL implementation matches the original in-memory one (and a hand-computed
 * expected), then roll back so nothing persists. Requires DATABASE_URL.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";
import { getRepStats, type RepStat } from "@/core/analytics/repStats";

type StatsClient = Prisma.TransactionClient;

// ── ORIGINAL implementation (findMany + in-memory reduce) kept as the oracle. ──
async function legacyGetRepStats(
  orgId: string,
  from: Date,
  to: Date,
  client: StatsClient,
): Promise<RepStat[]> {
  const users = await client.user.findMany({
    where: { orgId },
    select: { id: true, name: true, email: true, role: true },
    orderBy: { createdAt: "asc" },
  });
  if (users.length === 0) return [];

  const leads = await client.lead.findMany({
    where: { orgId, assignedAt: { gte: from, lte: to } },
    select: { assignedToId: true, firstResponseAt: true, createdAt: true, score: true, status: true },
  });

  type Acc = { total: number; secs: number[]; byScore: { HOT: number; WARM: number; COLD: number }; converted: number };
  const acc = new Map<string, Acc>(
    users.map((u) => [u.id, { total: 0, secs: [], byScore: { HOT: 0, WARM: 0, COLD: 0 }, converted: 0 }]),
  );

  for (const l of leads) {
    if (!l.assignedToId) continue;
    const s = acc.get(l.assignedToId);
    if (!s) continue;
    s.total++;
    if (l.firstResponseAt) s.secs.push((l.firstResponseAt.getTime() - l.createdAt.getTime()) / 1000);
    if (l.score === "HOT") s.byScore.HOT++;
    if (l.score === "WARM") s.byScore.WARM++;
    if (l.score === "COLD") s.byScore.COLD++;
    if (l.status === "CONVERTED") s.converted++;
  }

  return users.map((u) => {
    const s = acc.get(u.id)!;
    return {
      userId: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      total: s.total,
      avgResponseSec: s.secs.length > 0 ? s.secs.reduce((a, b) => a + b, 0) / s.secs.length : null,
      byScore: s.byScore,
      convertedCount: s.converted,
    };
  });
}

const FROM = new Date("2026-01-01T00:00:00.000Z");
const TO = new Date("2026-01-31T23:59:59.999Z");
const at = (iso: string) => new Date(iso);
const plus = (d: Date, s: number) => new Date(d.getTime() + s * 1000);

test("getRepStats: SQL aggregation === legacy in-memory, on identical seeded data", async () => {
  let assertionError: unknown = null;
  const ROLLBACK = Symbol("rollback");

  try {
    await db.$transaction(
      async (tx) => {
        const org = await tx.organization.create({ data: { name: "RepEquiv Org" } });

        const userA = await tx.user.create({
          data: { orgId: org.id, clerkUserId: randomUUID(), email: "a@x.test", name: "Rep A", role: "SALESPERSON", createdAt: at("2026-01-01T00:00:00Z") },
        });
        const userB = await tx.user.create({
          data: { orgId: org.id, clerkUserId: randomUUID(), email: "b@x.test", name: "Rep B", role: "SALESPERSON", createdAt: at("2026-01-02T00:00:00Z") },
        });

        const seed = [
          { u: userA.id, c: at("2026-01-02T10:00:00Z"), a: at("2026-01-02T10:00:00Z"), r: 30,  score: "HOT",  status: "QUALIFIED"  },
          { u: userA.id, c: at("2026-01-03T10:00:00Z"), a: at("2026-01-03T10:00:00Z"), r: 50,  score: "COLD", status: "CONVERTED"  },
          { u: userA.id, c: at("2026-01-04T10:00:00Z"), a: at("2026-01-04T10:00:00Z"), r: null, score: null,  status: "NEW"        },
          { u: userB.id, c: at("2026-01-05T10:00:00Z"), a: at("2026-01-05T10:00:00Z"), r: 70,  score: "WARM", status: "QUALIFYING" },
        ] as const;

        for (const s of seed) {
          await tx.lead.create({
            data: {
              orgId: org.id,
              assignedToId: s.u,
              assignedAt: s.a,
              createdAt: s.c,
              firstResponseAt: s.r == null ? null : plus(s.c, s.r),
              score: s.score ?? undefined,
              status: s.status,
              rawPayload: {},
            },
          });
        }

        // Noise that must be EXCLUDED:
        // (a) userA lead assigned outside the window
        await tx.lead.create({
          data: { orgId: org.id, assignedToId: userA.id, assignedAt: at("2025-12-20T10:00:00Z"), createdAt: at("2025-12-20T10:00:00Z"), firstResponseAt: at("2025-12-20T10:00:10Z"), score: "HOT", status: "QUALIFIED", rawPayload: {} },
        });
        // (b) unassigned lead in the same org
        await tx.lead.create({
          data: { orgId: org.id, createdAt: at("2026-01-06T10:00:00Z"), status: "NEW", rawPayload: {} },
        });
        // (c) a different org with its own user + assigned lead → proves org scoping
        const otherOrg = await tx.organization.create({ data: { name: "Other Org" } });
        const otherUser = await tx.user.create({
          data: { orgId: otherOrg.id, clerkUserId: randomUUID(), email: "c@x.test", role: "SALESPERSON" },
        });
        await tx.lead.create({
          data: { orgId: otherOrg.id, assignedToId: otherUser.id, assignedAt: at("2026-01-07T10:00:00Z"), createdAt: at("2026-01-07T10:00:00Z"), firstResponseAt: at("2026-01-07T10:00:05Z"), score: "HOT", status: "CONVERTED", rawPayload: {} },
        });

        const fresh = await getRepStats(org.id, FROM, TO, tx);
        const legacy = await legacyGetRepStats(org.id, FROM, TO, tx);

        const expected: RepStat[] = [
          { userId: userA.id, name: "Rep A", email: "a@x.test", role: "SALESPERSON", total: 3, avgResponseSec: 40, byScore: { HOT: 1, WARM: 0, COLD: 1 }, convertedCount: 1 },
          { userId: userB.id, name: "Rep B", email: "b@x.test", role: "SALESPERSON", total: 1, avgResponseSec: 70, byScore: { HOT: 0, WARM: 1, COLD: 0 }, convertedCount: 0 },
        ];

        try {
          assert.deepStrictEqual(fresh, legacy, "new SQL output must equal legacy in-memory output");
          assert.deepStrictEqual(fresh, expected, "new output must equal hand-computed expected");
        } catch (e) {
          assertionError = e;
        }

        throw ROLLBACK;
      },
      { timeout: 30_000, maxWait: 30_000 },
    );
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  } finally {
    await db.$disconnect();
  }

  if (assertionError) throw assertionError;
});
