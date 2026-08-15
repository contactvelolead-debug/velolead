/**
 * Equivalence test for the getOrgStats Postgres-aggregation rewrite.
 *
 * Runs against the real database (so the SQL aggregates are genuinely exercised)
 * but inside an interactive transaction that is ALWAYS rolled back — it seeds a
 * throwaway org with known leads, asserts the new implementation returns numbers
 * identical to the original in-memory implementation (and to a hand-computed
 * expected result), then throws a sentinel to undo every seeded row.
 *
 * Requires DATABASE_URL (loaded via --env-file in the npm script).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";
import { getOrgStats, type OrgStats } from "@/core/analytics/orgStats";

type StatsClient = Prisma.TransactionClient;

// ── The ORIGINAL implementation (findMany + in-memory reduce), kept here only as
//    the reference oracle for this test. Parameterised by client so it runs in tx.
async function legacyGetOrgStats(
  orgId: string,
  from: Date,
  to: Date,
  client: StatsClient,
): Promise<OrgStats> {
  const where = { orgId, createdAt: { gte: from, lte: to } } as const;

  const [leads, replyCount, medianRows] = await Promise.all([
    client.lead.findMany({
      where,
      select: {
        status: true,
        score: true,
        firstResponseAt: true,
        createdAt: true,
        sourceId: true,
        source: { select: { type: true, name: true } },
      },
    }),
    client.lead.count({
      where: { ...where, events: { some: { type: "REPLY_RECEIVED" } } },
    }),
    client.$queryRaw<[{ median: number | null }]>`
      SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (
        ORDER BY EXTRACT(EPOCH FROM ("firstResponseAt" - "createdAt"))::float8
      ) AS median
      FROM "Lead"
      WHERE "orgId" = ${orgId}
        AND "createdAt" >= ${from}::timestamptz
        AND "createdAt" <= ${to}::timestamptz
        AND "firstResponseAt" IS NOT NULL
    `,
  ]);

  const contacted = leads.filter((l) => l.firstResponseAt !== null);
  const responseSecs = contacted.map(
    (l) => (l.firstResponseAt!.getTime() - l.createdAt.getTime()) / 1000,
  );
  const avgResponseSec =
    responseSecs.length > 0
      ? responseSecs.reduce((a, b) => a + b, 0) / responseSecs.length
      : null;

  const byScore = { HOT: 0, WARM: 0, COLD: 0, unscored: 0 };
  const byStatus: Record<string, number> = {};
  const sourceMap = new Map<string, { type: string; name: string; count: number }>();

  for (const l of leads) {
    if (l.score === "HOT") byScore.HOT++;
    else if (l.score === "WARM") byScore.WARM++;
    else if (l.score === "COLD") byScore.COLD++;
    else byScore.unscored++;

    byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;

    const key = l.sourceId ?? "__none__";
    if (!sourceMap.has(key)) {
      sourceMap.set(key, {
        type: l.source?.type ?? "UNKNOWN",
        name: l.source?.name ?? "Direct",
        count: 0,
      });
    }
    sourceMap.get(key)!.count++;
  }

  return {
    period: { from, to },
    leadCount: leads.length,
    contactedCount: contacted.length,
    replyCount,
    replyRate: contacted.length > 0 ? replyCount / contacted.length : 0,
    bySource: Array.from(sourceMap.values()).sort((a, b) => b.count - a.count),
    byScore,
    byStatus,
    avgResponseSec,
    medianResponseSec:
      medianRows[0]?.median != null ? Number(medianRows[0].median) : null,
    convertedCount: byStatus["CONVERTED"] ?? 0,
    disqualifiedCount: byStatus["DISQUALIFIED"] ?? 0,
  };
}

// ── Seed helpers ──────────────────────────────────────────────────────────────
const FROM = new Date("2026-01-01T00:00:00.000Z");
const TO = new Date("2026-01-31T23:59:59.999Z");
const at = (iso: string) => new Date(iso);
const plus = (d: Date, secs: number) => new Date(d.getTime() + secs * 1000);

test("getOrgStats: SQL aggregation === legacy in-memory, on identical seeded data", async () => {
  let assertionError: unknown = null;
  const ROLLBACK = Symbol("rollback");

  try {
    await db.$transaction(
      async (tx) => {
        // ── Target org ──────────────────────────────────────────────────────
        const org = await tx.organization.create({ data: { name: "EquivTest Org" } });
        const meta = await tx.leadSource.create({
          data: { orgId: org.id, name: "Meta Form", type: "META", config: {} },
        });
        const web = await tx.leadSource.create({
          data: { orgId: org.id, name: "Website", type: "WEBSITE_FORM", config: {} },
        });

        // Known leads. response secs of contacted: 30,60,90,120,40 → avg 68, median 60.
        const seed = [
          { c: at("2026-01-02T10:00:00Z"), r: 30,  score: "HOT",  status: "QUALIFIED",    src: meta.id, reply: true  },
          { c: at("2026-01-03T10:00:00Z"), r: 60,  score: "WARM", status: "QUALIFYING",   src: meta.id, reply: true  },
          { c: at("2026-01-04T10:00:00Z"), r: 90,  score: "COLD", status: "DISQUALIFIED", src: web.id,  reply: false },
          { c: at("2026-01-05T10:00:00Z"), r: null, score: null,  status: "NEW",          src: null,    reply: false },
          { c: at("2026-01-06T10:00:00Z"), r: 120, score: "HOT",  status: "CONVERTED",    src: web.id,  reply: true  },
          { c: at("2026-01-07T10:00:00Z"), r: 40,  score: null,  status: "CONTACTED",    src: meta.id, reply: false },
        ] as const;

        for (const s of seed) {
          const lead = await tx.lead.create({
            data: {
              orgId: org.id,
              sourceId: s.src,
              score: s.score ?? undefined,
              status: s.status,
              firstResponseAt: s.r == null ? null : plus(s.c, s.r),
              createdAt: s.c,
              rawPayload: {},
            },
            select: { id: true },
          });
          if (s.reply) {
            await tx.event.create({
              data: { orgId: org.id, leadId: lead.id, type: "REPLY_RECEIVED" },
            });
          }
        }

        // ── Noise that must be EXCLUDED ─────────────────────────────────────
        // (a) Same org, outside the date window.
        await tx.lead.create({
          data: { orgId: org.id, score: "HOT", status: "NEW", createdAt: at("2025-12-15T10:00:00Z"), firstResponseAt: at("2025-12-15T10:00:10Z"), rawPayload: {} },
        });
        // (b) A different org, inside the window → proves org scoping.
        const otherOrg = await tx.organization.create({ data: { name: "Other Org" } });
        await tx.lead.create({
          data: { orgId: otherOrg.id, score: "HOT", status: "CONVERTED", createdAt: at("2026-01-10T10:00:00Z"), firstResponseAt: at("2026-01-10T10:00:05Z"), rawPayload: {} },
        });

        // ── Run both implementations on identical data ──────────────────────
        const fresh = await getOrgStats(org.id, FROM, TO, tx);
        const legacy = await legacyGetOrgStats(org.id, FROM, TO, tx);

        const expected: OrgStats = {
          period: { from: FROM, to: TO },
          leadCount: 6,
          contactedCount: 5,
          replyCount: 3,
          replyRate: 3 / 5,
          bySource: [
            { type: "META", name: "Meta Form", count: 3 },
            { type: "WEBSITE_FORM", name: "Website", count: 2 },
            { type: "UNKNOWN", name: "Direct", count: 1 },
          ],
          byScore: { HOT: 2, WARM: 1, COLD: 1, unscored: 2 },
          byStatus: { QUALIFIED: 1, QUALIFYING: 1, DISQUALIFIED: 1, NEW: 1, CONVERTED: 1, CONTACTED: 1 },
          avgResponseSec: 68,
          medianResponseSec: 60,
          convertedCount: 1,
          disqualifiedCount: 1,
        };

        try {
          assert.deepStrictEqual(fresh, legacy, "new SQL output must equal legacy in-memory output");
          assert.deepStrictEqual(fresh, expected, "new output must equal hand-computed expected");
        } catch (e) {
          assertionError = e; // capture; we still want to roll back
        }

        throw ROLLBACK; // undo every seeded row — nothing persists
      },
      { timeout: 30_000, maxWait: 30_000 },
    );
  } catch (e) {
    if (e !== ROLLBACK) throw e; // a real DB/transaction error
  } finally {
    await db.$disconnect();
  }

  if (assertionError) throw assertionError;
});
