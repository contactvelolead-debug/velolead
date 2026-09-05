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

/**
 * The client IP, as far as it can be trusted.
 *
 * X-Forwarded-For reads "client, proxy1, proxy2": each hop APPENDS the address
 * it saw. Everything to the left of the entry our own proxy added is therefore
 * whatever the caller chose to send. Taking the FIRST entry — which this did —
 * meant every IP rate limit could be turned off by sending the header yourself
 * and changing it each request, on endpoints that gate billed AI and WhatsApp
 * spend.
 *
 * The LAST entry is the one our proxy wrote, so that is the address to key on.
 * This assumes exactly one trusted proxy in front of the app, which is how it
 * is deployed (Render terminates TLS and forwards). Behind two, the second-last
 * would be the right pick — worth revisiting if that ever changes, and worth
 * noting that being wrong here degrades to over-limiting, never to no limit.
 */
export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff.split(",").map((h) => h.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1];
  }
  // Set by the proxy itself and not forwarded from the client, so it needs no
  // such treatment.
  return req.headers.get("x-real-ip") ?? "unknown";
}
