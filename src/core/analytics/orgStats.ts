import { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";

export interface OrgStats {
  period: { from: Date; to: Date };
  leadCount: number;
  contactedCount: number;
  replyCount: number;
  replyRate: number; // fraction 0-1
  bySource: Array<{ type: string; name: string; count: number }>;
  byScore: { HOT: number; WARM: number; COLD: number; unscored: number };
  byStatus: Record<string, number>;
  avgResponseSec: number | null;
  medianResponseSec: number | null;
  convertedCount: number;
  disqualifiedCount: number;
}

// Accept either the global client or a transaction client (used by tests).
type StatsClient = Prisma.TransactionClient;

/**
 * Aggregates entirely in Postgres — counts/avg/median via SQL, categorical
 * breakdowns via GROUP BY. No lead rows are loaded into the Node process, so
 * memory + transfer are O(distinct groups), not O(leads). All queries are scoped
 * by orgId + createdAt, hitting the orgId-leading composite indexes.
 */
export async function getOrgStats(
  orgId: string,
  from: Date,
  to: Date,
  client: StatsClient = db,
): Promise<OrgStats> {
  const where = { orgId, createdAt: { gte: from, lte: to } } as const;

  const [aggRows, replyCount, scoreGroups, statusGroups, sourceGroups] = await Promise.all([
    // Lead count, contacted count, and response-time stats in a single index scan.
    // AVG / PERCENTILE_CONT ignore NULLs, so non-contacted leads (firstResponseAt
    // IS NULL) are naturally excluded from avg/median — matching the old behaviour.
    client.$queryRaw<
      Array<{
        leadCount: number;
        contactedCount: number;
        avgResponseSec: number | null;
        medianResponseSec: number | null;
      }>
    >`
      SELECT
        COUNT(*)::int                 AS "leadCount",
        COUNT("firstResponseAt")::int AS "contactedCount",
        AVG(EXTRACT(EPOCH FROM ("firstResponseAt" - "createdAt")))::float8 AS "avgResponseSec",
        PERCENTILE_CONT(0.5) WITHIN GROUP (
          ORDER BY EXTRACT(EPOCH FROM ("firstResponseAt" - "createdAt"))::float8
        )::float8 AS "medianResponseSec"
      FROM "Lead"
      WHERE "orgId" = ${orgId}
        AND "createdAt" >= ${from}::timestamptz
        AND "createdAt" <= ${to}::timestamptz
    `,

    // Leads (in this period) that received at least one reply.
    client.lead.count({
      where: { ...where, events: { some: { type: "REPLY_RECEIVED" } } },
    }),

    client.lead.groupBy({ by: ["score"], where, _count: { _all: true } }),
    client.lead.groupBy({ by: ["status"], where, _count: { _all: true } }),
    client.lead.groupBy({ by: ["sourceId"], where, _count: { _all: true } }),
  ]);

  const agg = aggRows[0] ?? {
    leadCount: 0,
    contactedCount: 0,
    avgResponseSec: null,
    medianResponseSec: null,
  };

  // ── byScore ────────────────────────────────────────────────────────────────
  const byScore = { HOT: 0, WARM: 0, COLD: 0, unscored: 0 };
  for (const g of scoreGroups) {
    const n = g._count._all;
    if (g.score === "HOT") byScore.HOT += n;
    else if (g.score === "WARM") byScore.WARM += n;
    else if (g.score === "COLD") byScore.COLD += n;
    else byScore.unscored += n; // null score
  }

  // ── byStatus ───────────────────────────────────────────────────────────────
  const byStatus: Record<string, number> = {};
  for (const g of statusGroups) byStatus[g.status] = g._count._all;

  // ── bySource ───────────────────────────────────────────────────────────────
  // Resolve type/name for the grouped sourceIds in one extra query (bounded by
  // the number of distinct sources, not leads). NULL sourceId → "Direct".
  const sourceIds = sourceGroups
    .map((g) => g.sourceId)
    .filter((id): id is string => id !== null);
  const sources = sourceIds.length
    ? await client.leadSource.findMany({
        where: { id: { in: sourceIds } },
        select: { id: true, type: true, name: true },
      })
    : [];
  const sourceMeta = new Map(sources.map((s) => [s.id, s]));
  const bySource = sourceGroups
    .map((g) => {
      const meta = g.sourceId ? sourceMeta.get(g.sourceId) : undefined;
      return {
        type: meta?.type ?? "UNKNOWN",
        name: meta?.name ?? "Direct",
        count: g._count._all,
      };
    })
    .sort((a, b) => b.count - a.count);

  const contactedCount = agg.contactedCount;

  return {
    period: { from, to },
    leadCount: agg.leadCount,
    contactedCount,
    replyCount,
    replyRate: contactedCount > 0 ? replyCount / contactedCount : 0,
    bySource,
    byScore,
    byStatus,
    avgResponseSec: agg.avgResponseSec != null ? Number(agg.avgResponseSec) : null,
    medianResponseSec: agg.medianResponseSec != null ? Number(agg.medianResponseSec) : null,
    convertedCount: byStatus["CONVERTED"] ?? 0,
    disqualifiedCount: byStatus["DISQUALIFIED"] ?? 0,
  };
}
