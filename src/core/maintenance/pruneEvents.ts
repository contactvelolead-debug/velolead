/**
 * Deletes Event rows older than the retention window to keep the table bounded.
 *
 * Events are an append-only audit/timeline (~8 rows per lead). At 100k leads/mo
 * that's ~10M rows/year. Lead rows are NEVER pruned — only their old event trail.
 *
 * Caveat: monthly analytics reports older than the window lose reply-rate accuracy
 * (getOrgStats counts REPLY_RECEIVED events). 12 months keeps a full year of
 * reportable history. Bump RETENTION_MONTHS if you need longer.
 */
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";

const RETENTION_MONTHS = 12;

export async function pruneOldEvents(): Promise<void> {
  const cutoff = new Date();
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);

  const { count } = await db.event.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });

  logger.info({ count, cutoff: cutoff.toISOString() }, "pruneOldEvents: deleted old events");
}

// Rate-limit windows are 60s; anything older than an hour is long dead. Pruning
// daily keeps the RateLimit table bounded to roughly the last hour of windows.
const RATE_LIMIT_RETENTION_MS = 60 * 60 * 1000;

export async function pruneRateLimits(): Promise<void> {
  const cutoff = new Date(Date.now() - RATE_LIMIT_RETENTION_MS);

  const { count } = await db.rateLimit.deleteMany({
    where: { windowStart: { lt: cutoff } },
  });

  logger.info({ count, cutoff: cutoff.toISOString() }, "pruneRateLimits: deleted expired windows");
}
