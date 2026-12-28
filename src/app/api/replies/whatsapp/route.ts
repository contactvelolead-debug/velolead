/**
 * GET  — Meta hub.challenge for WABA messages subscription
 * POST — inbound WhatsApp messages (lead replies + owner commands), and
 *        smb_message_echoes: what the owner sent from the WhatsApp Business app on
 *        a coexistence number (recorded on the lead; pauses the AI there).
 *
 * Register this URL in Meta for Developers → your app → WhatsApp → Configuration:
 *   Callback URL: https://velolead.onrender.com/api/replies/whatsapp
 *   Verify Token: META_VERIFY_TOKEN (same as leadgen webhook)
 *   Webhook fields: messages, message_template_status_update, and
 *                   smb_message_echoes (only on coexistence)
 *
 * Fast path (< 2 s): verify → identify sender → save Message → enqueue job → 200.
 * All slow work (Claude classification, relay send) happens in the worker.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifySignature } from "@/sources/meta/verifySignature";
import { handleInboundMessage } from "@/core/leads/handleInboundMessage";
import { handleOwnerEcho } from "@/core/leads/handleOwnerEcho";
import { recordMetaDeliveryFailures } from "@/core/leads/recordDeliveryFailure";
import { inboundContent, metaMessageText } from "@/sources/whatsapp/inboundContent";
import { requestTemplateRefreshForWaba } from "@/core/org/metaTemplateSync";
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
}).passthrough(); // button replies and media captions live in type-specific keys

const waChangeSchema = z.object({
  field: z.string(),
  value: z.object({
    metadata:  z.object({ phone_number_id: z.string() }).optional(),
    contacts:  z.array(z.object({ profile: z.object({ name: z.string() }) })).optional(),
    messages:  z.array(waMessageSchema).optional(),
    statuses:  z.array(z.unknown()).optional(),  // delivery receipts — only "failed" matters
    // smb_message_echoes (coexistence): what the owner sent from the WhatsApp
    // Business app. Kept as unknown here and parsed one by one below, so a single
    // unexpected echo can never fail the envelope and drop real lead replies.
    message_echoes: z.array(z.unknown()).optional(),
  }),
});

// One echo. `to` is the customer — present only on echoes, which is how they
// are told apart from inbound messages. passthrough: tolerate extra fields.
const waEchoSchema = z.object({
  to:   z.string(),
  id:   z.string(),
  type: z.string().optional(),
  text: z.object({ body: z.string() }).optional(),
}).passthrough();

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
      // ── Owner replied from their phone (coexistence) ──────────────────────
      // Never routed through handleInboundMessage: `from` is the business number,
      // and an echo is not a customer speaking. See handleOwnerEcho.
      if (change.field === "smb_message_echoes") {
        const raw = change.value.message_echoes ?? change.value.messages ?? [];
        for (const item of raw) {
          const echo = waEchoSchema.safeParse(item);
          if (!echo.success) {
            reportError(new Error("WhatsApp echo: unrecognised shape"), {
              route:  "replies/whatsapp",
              errors: echo.error.flatten(),
              alert:  "owner-echo-unparseable",
              impact: "An owner reply sent from the WhatsApp app was not recorded, and the AI was not paused for it.",
            });
            continue;
          }
          await handleOwnerEcho({
            businessNumberKey: change.value.metadata?.phone_number_id,
            toPhone:           echo.data.to,
            text:              echo.data.text?.body ?? null,
            messageType:       echo.data.type ?? "message",
            providerMessageId: echo.data.id,
          });
        }
        continue;
      }

      // ── A template's approval status changed ──────────────────────────────
      // Only a trigger: the job re-reads the account with the org's own token, so
      // nothing in this payload is trusted. A failure here must not cost the real
      // messages in this delivery, and the poll catches anything missed.
      if (change.field === "message_template_status_update") {
        try {
          await requestTemplateRefreshForWaba(entry.id);
        } catch (err) {
          reportError(err, { route: "replies/whatsapp", wabaId: entry.id, impact: "A template status update waits for the next poll." });
        }
        continue;
      }

      if (change.field !== "messages") continue;
      const { messages, statuses, metadata } = change.value;
      if (statuses) {
        // Only an ack can come of a receipt: no lead hangs on it, so a failure here
        // must not make Meta redeliver the whole batch.
        try {
          await recordMetaDeliveryFailures(metadata?.phone_number_id, statuses);
        } catch (err) {
          reportError(err, { route: "replies/whatsapp", impact: "A failed delivery was not marked on its lead." });
        }
        continue;
      }
      if (!messages) continue;

      // WhatsApp profile name of the sender — names a brand-new lead created from
      // an incoming message. Meta sends it once per change, alongside `messages`.
      const senderName = change.value.contacts?.[0]?.profile?.name ?? null;

      for (const msg of messages) {
        const { text, caption } = metaMessageText(msg);
        const content = inboundContent(msg.type, text, caption);
        if (!content) continue;

        // Map Meta's payload → canonical, then hand off to the shared handler.
        // The tenant is the org that registered this business phone_number_id.
        await handleInboundMessage({
          businessNumberKey: metadata?.phone_number_id,
          fromPhone:         msg.from, // e.g. "919876543210"
          text:              content.text,
          nonText:           content.nonText,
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
