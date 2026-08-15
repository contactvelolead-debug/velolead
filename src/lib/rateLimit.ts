/**
 * Global fixed-window rate limiter backed by Postgres (no Redis, by design).
 *
 * State lives in the RateLimit table so the limit is enforced ACROSS ALL web
 * instances, not per-process. Each call atomically upserts the counter row for
 * the current (key, window) and reads back the new count in a single round-trip:
 *
 *   INSERT ... VALUES (key, windowStart, 1)
 *   ON CONFLICT (key, windowStart) DO UPDATE SET count = count + 1
 *   RETURNING count
 *
 * The window is epoch-aligned (floor(now / windowMs)), so every instance maps the
 * same wall-clock window to the same row. Old rows are pruned by the daily
 * maintenance cron (pruneRateLimits) — cheap and bounded.
 *
 * Protects public, unauthenticated endpoints (inbound webhook, embed widget) from
 * cost-spiking abuse: each accepted lead costs an AI call + a WhatsApp message.
 */
import type { PrismaClient } from "@prisma/client";
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";

export interface RateLimitResult {
  ok:         boolean;
  remaining:  number;
  retryAfter: number; // seconds until the window resets (only meaningful when !ok)
}

export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  client: PrismaClient = db, // override only in tests (separate connection)
): Promise<RateLimitResult> {
  const now         = Date.now();
  const windowMs    = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const retryAfter  = Math.max(1, Math.ceil((windowStart.getTime() + windowMs - now) / 1000));

  try {
    const rows = await client.$queryRaw<Array<{ count: number }>>`
      INSERT INTO "RateLimit" ("key", "windowStart", "count")
      VALUES (${key}, ${windowStart}, 1)
      ON CONFLICT ("key", "windowStart")
      DO UPDATE SET "count" = "RateLimit"."count" + 1
      RETURNING "count"
    `;
    const count = rows[0]?.count ?? 1;

    if (count > limit) {
      return { ok: false, remaining: 0, retryAfter };
    }
    return { ok: true, remaining: Math.max(0, limit - count), retryAfter: 0 };
  } catch (err) {
    // Fail OPEN: a limiter DB hiccup must never drop a legitimate lead
    // (CLAUDE.md: a lead must never be dropped). The per-org plan cap remains the
    // hard backstop on AI/WhatsApp spend.
    logger.warn({ key, err: String(err) }, "rateLimit: DB error — allowing request (fail-open)");
    return { ok: true, remaining: limit, retryAfter: 0 };
  }
}

/** Best-effort client IP from common proxy headers. */
export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}
