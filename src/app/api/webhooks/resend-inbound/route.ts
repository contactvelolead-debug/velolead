/**
 * POST /api/webhooks/resend-inbound — Email-to-Lead through Resend Inbound.
 *
 * Set up in Resend → Webhooks → Add endpoint:
 *   URL:    https://velolead.in/api/webhooks/resend-inbound
 *   Event:  email.received
 *   Secret: copy it into RESEND_WEBHOOK_SECRET
 *
 * Flow: verify the Svix signature on the RAW body → ignore anything but
 * email.received → fetch the full email by id → the shared Email-to-Lead
 * pipeline (processLeadEmail).
 *
 * If the email cannot be fetched we answer 503, never 200: Resend then redelivers
 * the webhook, and the lead is not lost to a momentary API failure.
 */
import { NextRequest, NextResponse } from "next/server";
import { env } from "@/lib/env";
import { verifySvixSignature } from "@/lib/svixVerify";
import { fetchResendReceivedEmail, toInboundLeadEmail } from "@/sources/email/resendInbound";
import { processLeadEmail } from "@/sources/email/processLeadEmail";
import { clientIp } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";

export async function POST(req: NextRequest) {
  // 1. Signature on the raw body — before parsing anything. No secret = no entry.
  const raw = await req.text();
  const signed = verifySvixSignature({
    secret:    env.RESEND_WEBHOOK_SECRET,
    id:        req.headers.get("svix-id"),
    timestamp: req.headers.get("svix-timestamp"),
    signature: req.headers.get("svix-signature"),
    body:      raw,
  });
  if (!signed) {
    logger.warn({ ip: clientIp(req) }, "Resend inbound: missing/invalid signature — rejected");
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let event: { type?: unknown; data?: { email_id?: unknown } };
  try { event = JSON.parse(raw); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // 2. Only received emails become leads; every other event is acknowledged.
  if (event.type !== "email.received") {
    return NextResponse.json({ received: true, ignored: String(event.type ?? "") });
  }
  const emailId = event.data?.email_id;
  if (typeof emailId !== "string" || !emailId) {
    logger.warn({ type: event.type }, "Resend inbound: email.received without an email_id — skipped");
    return NextResponse.json({ received: true });
  }

  // 3. The webhook carries no body — fetch it. A failure here asks for a retry.
  let email;
  try {
    email = toInboundLeadEmail(await fetchResendReceivedEmail(emailId));
  } catch (err) {
    logger.error({ emailId, err: String(err) }, "Resend inbound: could not fetch the email — 503 so Resend redelivers");
    return NextResponse.json({ error: "Temporary failure — please retry" }, { status: 503 });
  }
  if (!email) {
    logger.warn({ emailId }, "Resend inbound: email has no recipient — skipped");
    return NextResponse.json({ received: true });
  }

  // 4. The same pipeline every inbound-email provider ends in.
  return processLeadEmail(req, email);
}
