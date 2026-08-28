import { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";

export interface LeadTrendPoint {
  date: string; // "YYYY-MM-DD"
  leads: number;
  converted: number;
}

// Accept either the global client or a transaction client (used by tests).
type TrendClient = Prisma.TransactionClient;

/**
 * Daily lead counts (and how many of them converted) for the trend chart.
 * Aggregates entirely in Postgres — one GROUP BY day, scoped by orgId +
 * createdAt like getOrgStats, so transfer is O(days), not O(leads).
 * Zero-lead days are absent from the result; the chart fills the gaps.
 */
export async function getLeadTrend(
  orgId: string,
  from: Date,
  to: Date,
  client: TrendClient = db,
): Promise<LeadTrendPoint[]> {
  const rows = await client.$queryRaw<
    Array<{ date: string; leads: number; converted: number }>
  >`
    SELECT
      -- Bucket by the IST day, not the database session's timezone (UTC). A lead
      -- created at 02:00 IST is 20:30 UTC the PREVIOUS day, so grouping in UTC put
      -- every late-night enquiry on the wrong bar — and late-night enquiries are
      -- exactly what this product exists to answer.
      to_char(date_trunc('day', "createdAt" AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS date,
      COUNT(*)::int AS leads,
      COUNT(*) FILTER (WHERE "status" = 'CONVERTED')::int AS converted
    FROM "Lead"
    WHERE "orgId" = ${orgId}
      AND "createdAt" >= ${from}::timestamptz
      AND "createdAt" <= ${to}::timestamptz
    GROUP BY 1
    ORDER BY 1
  `;

  return rows.map((r) => ({
    date: r.date,
    leads: Number(r.leads),
    converted: Number(r.converted),
  }));
}
