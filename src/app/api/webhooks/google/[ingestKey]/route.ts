/**
 * POST /api/webhooks/google/:ingestKey — native Google Ads Lead Form webhook.
 *
 * Configured in Google Ads on the lead-form asset:
 *   Lead delivery option → Webhook integration
 *     URL: https://…/api/webhooks/google/<ingestKey>
 *     Key: the googleKey from the org's GOOGLE_ADS LeadSource config
 *
 * Auth is Google's own mechanism: the payload carries google_key, which must
 * match LeadSource.config.googleKey for THIS org. Mismatch, missing key, or
 * unconfigured source → 401, never ingest. Google sends an is_test ping when
 * the webhook is saved — acknowledged with 200, no lead created.
 *
 * A real lead flows through the one universal spine: normalizeGoogleLead →
 * ingestLead. Unexpected failures bubble to a 5xx so Google redelivers — a
 * lead must never be dropped.
 */
import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { db } from "@/db/prisma";
import { ACTIVE_CLIENT } from "@/core/org/clientLifecycle";
import { ingestLead } from "@/core/leads/ingestLead";
import { googleLeadSchema, normalizeGoogleLead } from "@/sources/google/googleAdsSource";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";

// Public endpoint — cap per key+IP (each accepted lead costs an AI call).
const RATE_LIMIT = 30;
const RATE_WINDOW_SECONDS = 60;

export async function POST(
  req: NextRequest,
  { params }: { params: { ingestKey: string } }
) {
  // 0. Rate-limit by ingest key + IP
  const rl = await rateLimit(
    `google:${params.ingestKey}:${clientIp(req)}`,
    RATE_LIMIT,
    RATE_WINDOW_SECONDS,
  );
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  // 1. Resolve org from the ingest key — never from the body
  const org = await db.organization.findFirst({
    // An archived client accepts nothing further — see clientLifecycle.
    where:  { ingestKey: params.ingestKey, ...ACTIVE_CLIENT },
    select: { id: true },
  });
  if (!org) {
    return NextResponse.json({ error: "Invalid ingest key" }, { status: 401 });
  }

  // 2. Parse body
  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = googleLeadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Unexpected payload shape" }, { status: 422 });
  }
  const payload = parsed.data;

  // 3. Validate google_key against THIS org's GOOGLE_ADS source — fail closed.
  const source = await db.leadSource.findFirst({
    where:  { orgId: org.id, type: "GOOGLE_ADS", isActive: true },
    select: { id: true, config: true },
  });
  const googleKey = (source?.config as { googleKey?: string } | null)?.googleKey;
  if (!googleKey || !payload.google_key || !timingSafeStrEqual(payload.google_key, googleKey)) {
    logger.warn(
      { orgId: org.id, configured: !!googleKey, ip: clientIp(req) },
      "Google webhook: google_key mismatch or source not configured — rejected",
    );
    return NextResponse.json({ error: "Invalid key" }, { status: 401 });
  }

  // 4. Google's setup test ping — acknowledge, create nothing.
  if (payload.is_test === true) {
    logger.info({ orgId: org.id }, "Google webhook: test ping acknowledged");
    return NextResponse.json({ received: true, test: true });
  }

  // 5. Normalize; skip anything with no way to contact the lead.
  const lead = normalizeGoogleLead(payload, org.id, source!.id);
  if (!lead.phone && !lead.email) {
    logger.warn({ orgId: org.id, leadId: payload.lead_id }, "Google webhook: no phone or email — skipped");
    return NextResponse.json({ received: true });
  }

  // 6. Ingest — identical spine to every other source. Failures bubble to 5xx
  //    so Google redelivers rather than the lead being dropped.
  const result = await ingestLead(lead);
  logger.info({ orgId: org.id, ...result }, "POST /api/webhooks/google/:key");

  return NextResponse.json({ received: true, ...result });
}

/** Length-safe, timing-safe compare (mirrors inboundReplyAuth.ts). */
function timingSafeStrEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
