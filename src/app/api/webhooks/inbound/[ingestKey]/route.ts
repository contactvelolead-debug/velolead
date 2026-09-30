/**
 * POST /api/webhooks/inbound/:ingestKey
 *
 * Generic lead intake endpoint used by:
 *   • The embeddable website form widget
 *   • The test simulateLead.ts script
 *
 * The ingest key identifies the org (no Clerk session needed).
 * The route resolves the appropriate LeadSource row for attribution,
 * then calls ingestLead — identical pipeline from here on.
 *
 * CORS headers are added so the embeddable snippet (served from any domain)
 * can POST cross-origin without a proxy.
 */
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { db } from "@/db/prisma";
import { ACTIVE_CLIENT } from "@/core/org/clientLifecycle";
import { websiteFormSource } from "@/sources/website/websiteFormSource";
import { ingestLead } from "@/core/leads/ingestLead";
import type { NormalizedLead } from "@/sources/LeadSource";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";

// Public, unauthenticated endpoint — cap submissions per key+IP to blunt abuse
// (each accepted lead costs an AI call + a WhatsApp message).
const RATE_LIMIT = 30;        // submissions
const RATE_WINDOW_SECONDS = 60;

const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

// ── Preflight ─────────────────────────────────────────────────────────────────
export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

// ── Ingest ────────────────────────────────────────────────────────────────────
export async function POST(
  req: NextRequest,
  { params }: { params: { ingestKey: string } }
) {
  // 0. Rate-limit by ingest key + IP
  const rl = await rateLimit(`inbound:${params.ingestKey}:${clientIp(req)}`, RATE_LIMIT, RATE_WINDOW_SECONDS);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { ...CORS, "Retry-After": String(rl.retryAfter) } },
    );
  }

  // 1. Resolve org from ingest key
  // findFirst, not findUnique: an ARCHIVED client must stop accepting leads.
  // Its website form would otherwise keep filing enquiries into an account
  // nobody is watching, and bill the agency for each one.
  const org = await db.organization.findFirst({
    where:  { ingestKey: params.ingestKey, ...ACTIVE_CLIENT },
    select: { id: true },
  });
  if (!org) {
    return NextResponse.json({ error: "Invalid ingest key" }, { status: 401, headers: CORS });
  }

  // 2. Find the best LeadSource for attribution
  //    Prefer WEBSITE_FORM; fall back to any generic source (SIMULATED).
  let source = await db.leadSource.findFirst({
    where: {
      orgId:    org.id,
      type:     { in: ["WEBSITE_FORM", "SIMULATED"] },
      isActive: true,
    },
    orderBy: { type: "asc" }, // SIMULATED < WEBSITE_FORM alphabetically — doesn't matter, just stable
    select:  { id: true, type: true },
  });

  // Nothing ever CREATED a website-form source. Email, Google Ads and IndiaMART
  // each have an "enable" action that inserts their row; the website form has
  // only a snippet to paste, so its row never existed. Leads still arrived — with
  // sourceId null — but every check that asks "is a lead source connected?" said
  // no for ever. For an agency's client that was unfixable: the setup card said
  // "needs 1 more thing: Connect a lead source" permanently, because the client
  // has no /sources page to connect one from, and analytics attributed nothing.
  //
  // So the first lead to arrive here registers the source. That is also the only
  // honest moment to do it: until a lead lands we cannot know the snippet was
  // actually installed.
  //
  // It must never cost the lead. The partial unique index on (orgId, type) for
  // WEBSITE_FORM makes two simultaneous first leads collide on P2002 — re-read
  // and use the winner's row. Any other failure is logged and the lead goes in
  // unattributed, exactly as it did before this block existed.
  if (!source) {
    try {
      source = await db.leadSource.create({
        data:   { orgId: org.id, name: "Website form", type: "WEBSITE_FORM", config: {} },
        select: { id: true, type: true },
      });
    } catch (err) {
      source = await db.leadSource.findFirst({
        where:  { orgId: org.id, type: "WEBSITE_FORM" },
        select: { id: true, type: true },
      }).catch(() => null);
      if (!source) {
        logger.warn({ orgId: org.id, err: String(err) }, "inbound: could not register website-form source — ingesting unattributed");
      }
    }
  }

  // 3. Parse body
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400, headers: CORS });
  }

  let parsed: NormalizedLead;
  try {
    parsed = websiteFormSource.parse(body, org.id);
    // Inject the resolved sourceId for proper attribution
    parsed = { ...parsed, sourceId: source?.id ?? null };
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: err.flatten() }, { status: 422, headers: CORS });
    }
    throw err;
  }

  // 4. Ingest (persist + enqueue) — identical to all other sources
  const result = await ingestLead(parsed);
  logger.info({ orgId: org.id, sourceType: source?.type ?? "unknown", ...result }, "POST /api/webhooks/inbound/:key");

  return NextResponse.json({ ok: true, ...result }, { headers: CORS });
}
