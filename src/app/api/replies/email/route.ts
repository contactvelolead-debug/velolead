/**
 * Inbound email reply — forwarded by your MX provider (Resend Inbound, Postmark, etc.).
 *
 * Setup:
 *   1. In your DNS, add an MX record pointing to your inbound email service.
 *   2. Configure the service to POST to a SECRET-bearing URL:
 *      https://velolead.onrender.com/api/replies/email?secret=INBOUND_REPLY_SECRET
 *      (or send it as the X-Velolead-Reply-Secret header).
 *   3. We identify the lead by the VERIFIED sender address. We do NOT trust any
 *      caller-supplied lead-id header — that was spoofable and has been removed.
 *
 * The endpoint is unsigned at the provider level, so the shared secret is the only
 * thing standing between the public internet and a billed Claude call. Fail closed.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { saveReply } from "@/core/leads/saveReply";
import { findLeadByEmailAcrossOrgs } from "@/core/leads/findLead";
import { verifyInboundReplySecret } from "@/lib/inboundReplyAuth";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";

// Per (sender+IP) cap. Each accepted reply costs a Claude qualifyLead call.
const RATE_LIMIT = 30;
const RATE_WINDOW_SECONDS = 60;

const bodySchema = z.object({
  from:    z.string(),
  subject: z.string().optional(),
  text:    z.string().optional(),
  html:    z.string().optional(),
  headers: z.record(z.string()).optional(),
}).passthrough();

export async function POST(req: NextRequest) {
  // 1. Shared-secret gate — BEFORE any DB write or lead lookup. Unsigned provider.
  if (!verifyInboundReplySecret(req)) {
    logger.warn({ ip: clientIp(req) }, "Email reply: missing/invalid secret — rejected");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 422 });
  }

  const { from, text, html } = parsed.data;
  const replyText = text ?? stripHtml(html ?? "");
  if (!replyText.trim()) {
    return NextResponse.json({ received: true }); // empty reply, nothing to do
  }

  // 2. Rate-limit by sender + IP (after auth, so abuse can't even reach here unkeyed).
  const emailAddr = extractEmail(from);
  const rl = await rateLimit(`reply-email:${emailAddr ?? "unknown"}:${clientIp(req)}`, RATE_LIMIT, RATE_WINDOW_SECONDS);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  // ── Find the lead by VERIFIED sender address ──────────────────────────────
  // We no longer trust any caller-supplied lead-id header (it was spoofable).
  // The org cannot be resolved up front, so use the bounded, warned cross-org
  // disambiguation rather than a silent findFirst that could cross tenants.
  if (!emailAddr) {
    logger.warn({ from }, "Email reply: unparseable sender");
    return NextResponse.json({ received: true });
  }

  const lead = await findLeadByEmailAcrossOrgs(emailAddr);
  if (!lead) {
    logger.warn({ from }, "Email reply: no matching lead");
    return NextResponse.json({ received: true }); // always 200 to avoid delivery retries
  }

  await saveReply({ leadId: lead.id, orgId: lead.orgId, channel: "email", body: replyText });

  return NextResponse.json({ received: true });
}

function extractEmail(from: string): string | null {
  const match = from.match(/<([^>]+)>/) ?? from.match(/([^\s]+@[^\s]+)/);
  return match?.[1] ?? null;
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
