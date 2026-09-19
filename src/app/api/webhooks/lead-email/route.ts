/**
 * POST /api/webhooks/lead-email — the Email-to-Lead inbox for providers that POST
 * the parsed email itself (Postmark Inbound, or any canonical parsed-email shape).
 *
 * The business auto-forwards portal lead-emails (99acres, MagicBricks, JustDial,
 * Facebook, …) to leads-<ingestKey>@INBOUND_EMAIL_DOMAIN, and the provider POSTs:
 *   https://…/api/webhooks/lead-email?secret=INBOUND_REPLY_SECRET
 *
 * Resend Inbound does NOT use this route: its webhook carries only an email id,
 * so it has its own signed route (/api/webhooks/resend-inbound) that fetches the
 * body first. Both end in the same processLeadEmail pipeline.
 *
 * The provider is unsigned, so the shared secret is the only gate before a billed
 * Claude call — fail closed.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { normalizeInboundEmail } from "@/sources/email/normalizeInboundEmail";
import { processLeadEmail } from "@/sources/email/processLeadEmail";
import { verifyInboundReplySecret } from "@/lib/inboundReplyAuth";
import { clientIp } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";

const bodySchema = z.object({
  to:      z.string(),
  from:    z.string().optional(),
  subject: z.string().optional(),
  text:    z.string().optional(),
  html:    z.string().optional(),
  headers: z.record(z.string()).optional(),
}).passthrough();

export async function POST(req: NextRequest) {
  // Shared-secret gate — BEFORE anything else. Unsigned provider.
  if (!verifyInboundReplySecret(req)) {
    logger.warn({ ip: clientIp(req) }, "Lead email: missing/invalid secret — rejected");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let rawBody: unknown;
  try { rawBody = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Map the provider's payload (Postmark / canonical) → one shape.
  const parsed = bodySchema.safeParse(normalizeInboundEmail(rawBody));
  if (!parsed.success) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 422 });
  }

  return processLeadEmail(req, parsed.data);
}
