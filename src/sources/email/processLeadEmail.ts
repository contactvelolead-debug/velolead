/**
 * The Email-to-Lead pipeline, shared by every inbound-email provider.
 *
 * A provider route authenticates its own delivery (a shared secret, or a signed
 * webhook), turns the email into an InboundLeadEmail, and hands it here:
 *
 *   rate limit → org by ingestKey from the `to` address → Facebook detection →
 *   AI-parse → ingestLead (the one universal spine).
 *
 * Past authentication we NEVER throw to the caller: log + 200 for an email that
 * can never become a lead, 503 for an infrastructure fault so the provider
 * redelivers and the lead survives.
 */
import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { db } from "@/db/prisma";
import { ACTIVE_CLIENT } from "@/core/org/clientLifecycle";
import { ingestLead } from "@/core/leads/ingestLead";
import { parseLeadEmail, normalizeEmailLead } from "@/sources/email/emailLeadSource";
import { detectFacebook } from "@/sources/email/detectFacebook";
import { extractIngestKey } from "@/sources/email/ingestKeyAddress";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";

// Per (ingestKey+IP) cap. Each accepted email costs a Claude parse call.
const RATE_LIMIT = 30;
const RATE_WINDOW_SECONDS = 60;

export interface InboundLeadEmail {
  to:       string;
  from?:    string;
  subject?: string;
  text?:    string;
  html?:    string;
  headers?: Record<string, string>;
}

export async function processLeadEmail(req: NextRequest, email: InboundLeadEmail): Promise<NextResponse> {
  const { to, from, subject, text, html, headers } = email;

  try {
    const ingestKey = extractIngestKey(to);

    // 1. Rate-limit by ingest key + IP.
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

    // 2. Resolve org from the ingest key — fail closed, NEVER guess across orgs.
    const org = await db.organization.findFirst({
      // An archived client accepts nothing further — see clientLifecycle.
      where:  { ingestKey, ...ACTIVE_CLIENT },
      select: { id: true },
    });
    if (!org) {
      logger.warn({ to }, "Lead email: unknown ingest key — skipped");
      return NextResponse.json({ received: true }); // 200 so the provider doesn't retry
    }

    // 3. Attribute to the org's EMAIL_INBOX source if one exists.
    const source = await db.leadSource.findFirst({
      where:  { orgId: org.id, type: "EMAIL_INBOX", isActive: true },
      select: { id: true },
    });

    // 4. Dedup key: Message-ID header when present, else a stable content hash.
    const messageId = headers
      ? Object.entries(headers).find(([k]) => k.toLowerCase() === "message-id")?.[1]
      : undefined;
    const providerLeadId =
      messageId?.trim().replace(/^<|>$/g, "") ||
      "sha256:" +
        createHash("sha256")
          .update([to, from ?? "", subject ?? "", text ?? ""].join("\n"))
          .digest("hex");

    // 5. Detect Facebook Lead Ads emails. The business AUTO-FORWARDS these, so
    //    the Meta fingerprints live in the subject/body, not the `from` header.
    const fb = detectFacebook({ from, subject, text, html });

    // 6. AI-parse (regex fallback inside — never throws). FB emails get the
    //    Facebook-aware extraction prompt so we read the lead-form fields and
    //    ignore Meta's own metadata/footer.
    const lead = await parseLeadEmail({ subject, text, html, isFacebook: fb.isFacebook });

    // 7. Nothing contactable extracted.
    if (!lead.phone && !lead.email) {
      // Generic (non-FB) email → log + 200 skip.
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

    // 8. Ingest — identical spine to every other source. Tag FB attribution.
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
    logger.info({ orgId: org.id, ...result }, "Lead email ingested");

    return NextResponse.json({ received: true, ...result });
  } catch (err) {
    // 503, NOT 200 — so the provider retries and the lead survives.
    //
    // Everything that can fail on the way here has already been handled: the
    // Facebook detector is pure, and parseLeadEmail is written to never throw
    // (regex fallback inside). So the ONLY errors that reach this catch are
    // infrastructure — Postgres unreachable, pg-boss mid-restart — which is
    // exactly the case a redelivery fixes. Raw fields stay in the log either
    // way, so a lead is still recoverable if every retry is exhausted.
    logger.error(
      { err: String(err), to, from, subject, text: text?.slice(0, 2000) },
      "Lead email: ingest FAILED — returning 503 so the provider redelivers",
    );
    return NextResponse.json({ error: "Temporary failure — please retry" }, { status: 503 });
  }
}

