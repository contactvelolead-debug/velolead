/**
 * POST — inbound WhatsApp messages from Gupshup (lead replies + owner commands).
 *
 * Configure in Gupshup → your WhatsApp app → Settings → Callback URL:
 *   https://velolead.onrender.com/api/webhooks/gupshup?secret=<INBOUND_REPLY_SECRET>
 *
 * AUTH: Gupshup does NOT sign inbound callbacks (verified against current docs —
 * there is no HMAC/signature header). So, exactly like the unsigned MSG91/email
 * reply webhooks, we gate on a shared secret WE choose (env.INBOUND_REPLY_SECRET),
 * embedded in the callback URL (or the X-Velolead-Reply-Secret header). FAIL CLOSED:
 * if the secret is unset, every request is rejected.
 *
 * Fast path (< 2 s): gate → parse → map to canonical → handleInboundMessage → 200.
 * All slow work (Claude classification) is enqueued and runs in the worker.
 *
 * Gupshup inbound payload (version 2):
 *   { app, timestamp, version, type, payload: { id, source, type, payload: { text },
 *     sender: { phone, name }, context?: { id, gsId } } }
 *   • top-level type === "message"  → a real user message (else: delivery/status event)
 *   • payload.type   === "text"     → a text message (we only handle text today)
 *   • payload.payload.text          → the message body
 *   • payload.source                → the sender's (lead's) WhatsApp number
 *   • app (top-level)               → identifies the tenant (matches providerConfig.appName)
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleInboundMessage } from "@/core/leads/handleInboundMessage";
import { verifyInboundReplySecret } from "@/lib/inboundReplyAuth";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";

// Per-IP cap. Each accepted reply costs a Claude qualifyLead call. Gupshup delivers
// one event per request (no batching), so this can be tighter than the Meta route's.
const RATE_LIMIT = 120;
const RATE_WINDOW_SECONDS = 60;

// ── Payload schema ────────────────────────────────────────────────────────────
// Tolerant: every field optional so unknown/partial events parse and are then
// ignored, rather than 4xx-ing (which would make Gupshup retry).
const gupshupSchema = z.object({
  app:     z.string().optional(),
  type:    z.string().optional(), // "message" | "message-event" | "user-event" | …
  payload: z
    .object({
      id:      z.string().optional(),
      source:  z.string().optional(),
      type:    z.string().optional(), // "text" | "image" | "location" | …
      payload: z.object({ text: z.string().optional() }).passthrough().optional(),
      sender:  z.object({ phone: z.string().optional(), name: z.string().optional() }).passthrough().optional(),
      context: z.object({ id: z.string().optional(), gsId: z.string().optional() }).passthrough().optional(),
      // Click-to-WhatsApp attribution. Gupshup's exact field name for this is NOT
      // verified against a live account, so accept either key as unknown and parse
      // defensively downstream — an unexpected shape must never drop the message.
      referral: z.unknown().optional(),
      source_url: z.unknown().optional(),
    })
    .passthrough()
    .optional(),
});

export async function POST(req: NextRequest) {
  // 1. Shared-secret gate — BEFORE any DB write or lead lookup (unsigned provider).
  if (!verifyInboundReplySecret(req)) {
    logger.warn({ ip: clientIp(req) }, "Gupshup webhook: missing/invalid secret — rejected");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // 2. Rate-limit by IP (after auth — unauthenticated traffic never reaches here).
  const rl = await rateLimit(`reply-wa-gupshup:${clientIp(req)}`, RATE_LIMIT, RATE_WINDOW_SECONDS);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = gupshupSchema.safeParse(body);
  if (!parsed.success) {
    logger.warn({ errors: parsed.error.flatten() }, "Gupshup webhook: unrecognised payload shape");
    return NextResponse.json({ received: true }); // ack so Gupshup doesn't retry
  }

  const { app, type, payload } = parsed.data;

  // Ignore everything that isn't an inbound user message (delivery/status/etc),
  // and within messages handle only text — mirrors the Meta route.
  const text = payload?.payload?.text;
  if (type === "message" && payload?.type === "text" && payload.source && text) {
    await handleInboundMessage({
      businessNumberKey: app,            // matches WhatsAppAccount.providerConfig.appName
      fromPhone:         payload.source, // sender's (lead's) WhatsApp number, E.164
      text,
      providerMessageId: payload.id,
      contextMessageId:  payload.context?.id,
      // Names a lead created from a first-contact message (CTWA / wa.me / QR).
      senderName:        payload.sender?.name ?? null,
      referral:          payload.referral,
    });
  }

  return NextResponse.json({ received: true });
}
