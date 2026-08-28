/**
 * POST /api/webhooks/lead-email — the Email-to-Lead inbox.
 *
 * The business auto-forwards portal lead-emails (99acres, MagicBricks,
 * JustDial, …) to leads-<ingestKey>@INBOUND_EMAIL_DOMAIN. The inbound email
 * provider (Resend Inbound / Postmark / etc.) POSTs the parsed email here:
 *   https://…/api/webhooks/lead-email?secret=INBOUND_REPLY_SECRET
 *
 * Flow: secret gate → rate limit → org by ingestKey from the `to` address →
 * AI-parse the email → ingestLead (the one universal spine).
 *
 * The provider is unsigned, so the shared secret is the only gate before a
 * billed Claude call — fail closed (mirrors /api/replies/email). Past the
 * gate we NEVER throw to the caller: log + 200, or the provider retry-storms
 * the same unparseable email forever.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "crypto";
import { db } from "@/db/prisma";
import { ingestLead } from "@/core/leads/ingestLead";
import { parseLeadEmail, normalizeEmailLead } from "@/sources/email/emailLeadSource";
import { detectFacebook } from "@/sources/email/detectFacebook";
import { normalizeInboundEmail } from "@/sources/email/normalizeInboundEmail";
import { verifyInboundReplySecret } from "@/lib/inboundReplyAuth";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";

// Per (ingestKey+IP) cap. Each accepted email costs a Claude parse call.
const RATE_LIMIT = 30;
const RATE_WINDOW_SECONDS = 60;

const bodySchema = z.object({
  to:      z.string(),
  from:    z.string().optional(),
  subject: z.string().optional(),
  text:    z.string().optional(),
  html:    z.string().optional(),
  headers: z.record(z.string()).optional(),
}).passthrough();

export async function POST(req: NextRequest) {
  // 1. Shared-secret gate — BEFORE anything else. Unsigned provider.
  if (!verifyInboundReplySecret(req)) {
    logger.warn({ ip: clientIp(req) }, "Lead email: missing/invalid secret — rejected");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let rawBody: unknown;
  try { rawBody = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Map the provider's payload (Resend / Postmark / canonical) → one shape.
  // Different inbound-email providers POST different field names; the adapter
  // normalises them so everything below is provider-agnostic.
  const parsed = bodySchema.safeParse(normalizeInboundEmail(rawBody));
  if (!parsed.success) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 422 });
  }
  const { to, from, subject, text, html, headers } = parsed.data;

  try {
    const ingestKey = extractIngestKey(to);

    // 2. Rate-limit by ingest key + IP (after auth, mirrors the reply route).
    const rl = await rateLimit(
      `lead-email:${ingestKey ?? "unknown"}:${clientIp(req)}`,
      RATE_LIMIT,
      RATE_WINDOW_SECONDS,
    );
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Too many requests" },
        { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
      );
    }

    if (!ingestKey) {
      logger.warn({ to }, "Lead email: recipient is not a leads-<ingestKey> address — skipped");
      return NextResponse.json({ received: true });
    }

    // 3. Resolve org from the ingest key — fail closed, NEVER guess across orgs.
    const org = await db.organization.findUnique({
      where:  { ingestKey },
      select: { id: true },
    });
    if (!org) {
      logger.warn({ to }, "Lead email: unknown ingest key — skipped");
      return NextResponse.json({ received: true }); // 200 so the provider doesn't retry
    }

    // 4. Attribute to the org's EMAIL_INBOX source if one exists.
    const source = await db.leadSource.findFirst({
      where:  { orgId: org.id, type: "EMAIL_INBOX", isActive: true },
      select: { id: true },
    });

    // 5. Dedup key: Message-ID header when present, else a stable content hash.
    const messageId = headers
      ? Object.entries(headers).find(([k]) => k.toLowerCase() === "message-id")?.[1]
      : undefined;
    const providerLeadId =
      messageId?.trim().replace(/^<|>$/g, "") ||
      "sha256:" +
        createHash("sha256")
          .update([to, from ?? "", subject ?? "", text ?? ""].join("\n"))
          .digest("hex");

    // 6. Detect Facebook Lead Ads emails. The business AUTO-FORWARDS these, so
    //    the Meta fingerprints live in the subject/body, not the `from` header.
    const fb = detectFacebook({ from, subject, text, html });

    // 7. AI-parse (regex fallback inside — never throws). FB emails get the
    //    Facebook-aware extraction prompt so we read the lead-form fields and
    //    ignore Meta's own metadata/footer.
    const lead = await parseLeadEmail({ subject, text, html, isFacebook: fb.isFacebook });

    // 8. Nothing contactable extracted.
    if (!lead.phone && !lead.email) {
      // Generic (non-FB) email → keep the original behaviour: log + 200 skip.
      if (!fb.isFacebook) {
        logger.warn({ orgId: org.id, subject }, "Lead email: nothing contactable extracted — skipped");
        return NextResponse.json({ received: true });
      }

      // 🚨 NO-DROP GUARD (CLAUDE.md principle #1). A Facebook "view your lead"
      // link-only notification arrived with no contact details. NEVER drop it:
      // ingest so it is VISIBLE in /leads, and write a FAILED event so the
      // dashboard flags it for the owner to open in Meta Business Suite.
      const linkOnly = await ingestLead(
        normalizeEmailLead(lead, org.id, source?.id ?? null, providerLeadId, subject, {
          channel: "facebook",
          facebook: fb.meta,
          linkOnly: true,
        }),
      );
      // Skip the flag on a dedup hit — the event already exists for this lead.
      if (!linkOnly.duplicate) {
        await db.event.create({
          data: {
            orgId:  org.id,
            leadId: linkOnly.leadId,
            type:   "FAILED",
            meta: {
              reason: "facebook_link_only",
              note:
                "Facebook lead arrived without contact details — open it in Meta " +
                "Business Suite, or enable full-data lead emails.",
            },
          },
        });
      }
      logger.warn(
        { orgId: org.id, subject, ...linkOnly },
        "Facebook link-only lead — ingested (not dropped) + flagged FAILED",
      );
      return NextResponse.json({ received: true, ...linkOnly });
    }

    // 9. Ingest — identical spine to every other source. Tag FB attribution.
    const result = await ingestLead(
      normalizeEmailLead(
        lead,
        org.id,
        source?.id ?? null,
        providerLeadId,
        subject,
        fb.isFacebook ? { channel: "facebook", facebook: fb.meta } : undefined,
      ),
    );
    logger.info({ orgId: org.id, ...result }, "POST /api/webhooks/lead-email");

    return NextResponse.json({ received: true, ...result });
  } catch (err) {
    // 503, NOT 200 — so the provider retries and the lead survives.
    //
    // Everything that can fail on the way here has already been handled: the
    // Facebook detector is pure, and parseLeadEmail is written to never throw
    // (regex fallback inside). So the ONLY errors that reach this catch are
    // infrastructure — Postgres unreachable, pg-boss mid-restart — which is
    // exactly the case a redelivery fixes.
    //
    // Returning 200 acknowledged the email and threw the lead away on the first
    // transient blip, leaving it recoverable only by reading server logs. The
    // "provider retries forever" worry does not apply to a transient fault: the
    // next attempt succeeds. Raw fields stay in the log either way, so a lead is
    // still recoverable if every retry is exhausted.
    logger.error(
      { err: String(err), to, from, subject, text: text?.slice(0, 2000) },
      "Lead email: ingest FAILED — returning 503 so the provider redelivers",
    );
    return NextResponse.json({ error: "Temporary failure — please retry" }, { status: 503 });
  }
}

/** "Name <leads-abc123@inbound.velolead.in>" | "leads-abc123@…" → "abc123" */
function extractIngestKey(to: string): string | null {
  const addr = to.match(/<([^>]+)>/)?.[1] ?? to;
  const m = addr.trim().match(/^leads-([^@\s]+)@/i);
  return m?.[1] ?? null;
}
