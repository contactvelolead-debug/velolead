/**
 * GET  — Meta hub.challenge for WABA messages subscription
 * POST — inbound WhatsApp messages (lead replies + owner commands)
 *
 * Register this URL in Meta for Developers → your app → WhatsApp → Configuration:
 *   Callback URL: https://velolead.onrender.com/api/replies/whatsapp
 *   Verify Token: META_VERIFY_TOKEN (same as leadgen webhook)
 *   Webhook fields: messages
 *
 * Fast path (< 2 s): verify → identify sender → save Message → enqueue job → 200.
 * All slow work (Claude classification, relay send) happens in the worker.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifySignature } from "@/sources/meta/verifySignature";
import { handleInboundMessage } from "@/core/leads/handleInboundMessage";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { reportError } from "@/lib/reportError";

// Defense in depth: this route is already HMAC-verified, but cap per-IP delivery
// volume so a leaked/abused signature can't fan out unbounded work. A single Meta
// delivery batches many messages, so the limit is generous.
const RATE_LIMIT = 120;
const RATE_WINDOW_SECONDS = 60;

// ── GET — hub challenge ───────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const p = new URL(req.url).searchParams;
  if (
    p.get("hub.mode")         === "subscribe" &&
    p.get("hub.verify_token") === env.META_VERIFY_TOKEN &&
    p.get("hub.challenge")
  ) {
    return new Response(p.get("hub.challenge")!, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
}

// ── Payload schema ────────────────────────────────────────────────────────────

const waMessageSchema = z.object({
  from:      z.string(),
  id:        z.string(),
  timestamp: z.string(),
  type:      z.string(),
  text:      z.object({ body: z.string() }).optional(),
  context:   z.object({ from: z.string(), id: z.string() }).optional(),
  // Click-to-WhatsApp attribution — Meta attaches this to the FIRST message of a
  // conversation started from an ad. passthrough + unknown so an unexpected shape
  // can never fail parsing and drop the message.
  referral:  z.unknown().optional(),
});

const waChangeSchema = z.object({
  field: z.string(),
  value: z.object({
    metadata:  z.object({ phone_number_id: z.string() }).optional(),
    contacts:  z.array(z.object({ profile: z.object({ name: z.string() }) })).optional(),
    messages:  z.array(waMessageSchema).optional(),
    statuses:  z.array(z.unknown()).optional(),  // delivery receipts — ignored
  }),
});

const waPayloadSchema = z.object({
  object: z.string(),
  entry:  z.array(z.object({ id: z.string(), changes: z.array(waChangeSchema) })),
});

// ── POST — inbound message ────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const rawBody    = await req.text();
  const sigHeader  = req.headers.get("x-hub-signature-256") ?? "";

  if (!verifySignature(rawBody, sigHeader)) {
    logger.warn({}, "WhatsApp reply webhook: signature mismatch");
    return new Response("Unauthorized", { status: 401 });
  }

  // Rate-limit by IP (after signature verification — unsigned traffic never gets here).
  const rl = await rateLimit(`reply-wa:${clientIp(req)}`, RATE_LIMIT, RATE_WINDOW_SECONDS);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  let payload: unknown;
  try { payload = JSON.parse(rawBody); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = waPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    // Ack anyway — a non-200 makes Meta retry a shape we cannot parse, for ever.
    // But this is not a warning-level event: if Meta ever changes the envelope,
    // EVERY inbound reply lands here and is discarded, and the only symptom is
    // that customers quietly stop getting answers. Escalate so it is noticed on
    // the first message rather than the thousandth.
    reportError(new Error("WhatsApp reply: unrecognised payload shape"), {
      route:  "replies/whatsapp",
      errors: parsed.error.flatten(),
      alert:  "inbound-payload-unparseable",
      impact: "Inbound WhatsApp replies matching this shape are being discarded.",
    });
    return NextResponse.json({ received: true });
  }

  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== "messages") continue;
      const { messages, statuses, metadata } = change.value;
      if (statuses) continue; // delivery receipts — nothing to do
      if (!messages) continue;

      // WhatsApp profile name of the sender — names a brand-new lead created from
      // an incoming message. Meta sends it once per change, alongside `messages`.
      const senderName = change.value.contacts?.[0]?.profile?.name ?? null;

      for (const msg of messages) {
        if (msg.type !== "text" || !msg.text?.body) continue; // only handle text

        // Map Meta's payload → canonical, then hand off to the shared handler.
        // The tenant is the org that registered this business phone_number_id.
        await handleInboundMessage({
          businessNumberKey: metadata?.phone_number_id,
          fromPhone:         msg.from, // e.g. "919876543210"
          text:              msg.text.body,
          providerMessageId: msg.id,
          contextMessageId:  msg.context?.id,
          senderName,
          referral:          msg.referral,
        });
      }
    }
  }

  return NextResponse.json({ received: true });
}
