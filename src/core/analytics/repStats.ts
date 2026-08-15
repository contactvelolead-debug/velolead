import { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";

export interface RepStat {
  userId:        string;
  name:          string | null;
  email:         string;
  role:          string;
  total:         number;        // leads assigned in period
  avgResponseSec: number | null; // firstResponseAt - createdAt (pipeline speed)
  byScore:       { HOT: number; WARM: number; COLD: number };
  convertedCount: number;
}

// Accept either the global client or a transaction client (used by tests).
type StatsClient = Prisma.TransactionClient;

/**
 * Per-rep stats, aggregated entirely in Postgres. One GROUP BY query computes
 * every per-user metric with conditional (FILTER) aggregates; no lead rows are
 * loaded into the Node process. Scoped by orgId + assignedAt window, hitting the
 * [orgId, assignedToId] composite index.
 */
export async function getRepStats(
  orgId: string,
  from:  Date,
  to:    Date,
  client: StatsClient = db,
): Promise<RepStat[]> {
  const users = await client.user.findMany({
    where:   { orgId },
    select:  { id: true, name: true, email: true, role: true },
    orderBy: { createdAt: "asc" },
  });
  if (users.length === 0) return [];

  // total / avg / per-score / converted per rep — all in one grouped scan.
  // AVG ignores NULL response times, matching the old contacted-only average.
  const rows = await client.$queryRaw<
    Array<{
      assignedToId:   string;
      total:          number;
      avgResponseSec: number | null;
      hot:            number;
      warm:           number;
      cold:           number;
      converted:      number;
    }>
  >`
    SELECT
      "assignedToId",
      COUNT(*)::int                                                       AS "total",
      AVG(EXTRACT(EPOCH FROM ("firstResponseAt" - "createdAt")))::float8  AS "avgResponseSec",
      COUNT(*) FILTER (WHERE "score"  = 'HOT'::"LeadScore")::int          AS "hot",
      COUNT(*) FILTER (WHERE "score"  = 'WARM'::"LeadScore")::int         AS "warm",
      COUNT(*) FILTER (WHERE "score"  = 'COLD'::"LeadScore")::int         AS "cold",
      COUNT(*) FILTER (WHERE "status" = 'CONVERTED'::"LeadStatus")::int   AS "converted"
    FROM "Lead"
    WHERE "orgId" = ${orgId}
      AND "assignedAt" >= ${from}::timestamptz
      AND "assignedAt" <= ${to}::timestamptz
      AND "assignedToId" IS NOT NULL
    GROUP BY "assignedToId"
  `;

  const byUser = new Map(rows.map((r) => [r.assignedToId, r]));

  // Map over users (stable createdAt order) so reps with zero leads still appear.
  return users.map((u) => {
    const r = byUser.get(u.id);
    return {
      userId:         u.id,
      name:           u.name,
      email:          u.email,
      role:           u.role,
      total:          r?.total ?? 0,
      avgResponseSec: r && r.avgResponseSec != null ? Number(r.avgResponseSec) : null,
      byScore:        { HOT: r?.hot ?? 0, WARM: r?.warm ?? 0, COLD: r?.cold ?? 0 },
      convertedCount: r?.converted ?? 0,
    };
  });
}
