/**
 * POST — inbound WhatsApp messages from Gupshup, scoped to ONE org by ingestKey.
 *
 * Configure in Gupshup → your WhatsApp app → Webhooks → Callback URL:
 *   https://<app>/api/webhooks/gupshup/<that org's ingestKey>?t=<signed token>
 *   (copy it from Settings → Channels — never assemble it by hand)
 *
 * ── Why this exists alongside /api/webhooks/gupshup ──────────────────────────
 * The original route authenticates with env.INBOUND_REPLY_SECRET — ONE secret for
 * the whole deployment. To use it, every customer would have to be handed that
 * same secret to paste into their own Gupshup dashboard. Anyone holding it could
 * then POST a message naming ANOTHER customer's Gupshup app and have it delivered
 * into that customer's inbox. A shared secret cannot separate tenants.
 *
 * ingestKey is per-org, unique and unguessable (uuid), and is already how the
 * website-form and Google Ads webhooks authenticate. Using it here means the URL
 * we show a customer is safe to show ONLY to them, and knowing one customer's URL
 * grants nothing over any other.
 *
 * Defence in depth: the ingestKey says which org the caller claims to be, and the
 * Gupshup app name independently resolves the tenant. If those two disagree the
 * message is dropped rather than delivered to either.
 *
 * Fast path (< 2 s): resolve → parse → handleInboundMessage → 200. All slow work
 * (Claude classification) is enqueued and runs in the worker.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleInboundMessage } from "@/core/leads/handleInboundMessage";
import { resolveOrgByBusinessNumberKey } from "@/core/org/resolveOrg";
import { db } from "@/db/prisma";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";
import { verifyGupshupCallbackToken } from "@/lib/gupshupCallbackAuth";

// Per-key cap. Each accepted reply costs a Claude call, and Gupshup delivers one
// event per request (no batching), so this can be tight.
const RATE_LIMIT = 120;
const RATE_WINDOW_SECONDS = 60;

// Tolerant: every field optional so unknown/partial events parse and are ignored
// rather than 4xx-ing (which would make Gupshup retry).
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
      // Click-to-WhatsApp attribution. Gupshup's exact field name is NOT verified
      // against a live account, so accept either key as unknown and parse
      // defensively downstream — an unexpected shape must never drop the message.
      referral:   z.unknown().optional(),
      source_url: z.unknown().optional(),
    })
    .passthrough()
    .optional(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: { ingestKey: string } },
) {
  // 1. Rate-limit per key + IP, BEFORE any DB write.
  const rl = await rateLimit(`reply-wa-gs:${params.ingestKey}:${clientIp(req)}`, RATE_LIMIT, RATE_WINDOW_SECONDS);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  // 2. The ingestKey alone is NOT a credential. It is public: every customer's
  //    website widget embeds it. With only the key, a forged message "from" the
  //    owner's number would run as an owner command — marking leads won/lost, or
  //    relaying text to that business's leads from its own WhatsApp number. The
  //    callback URL therefore also carries a per-org signed token that is shown
  //    only on the business's own settings page. Checked before any database read.
  if (!verifyGupshupCallbackToken(params.ingestKey, req.nextUrl.searchParams.get("t"))) {
    logger.warn({ ip: clientIp(req) }, "Gupshup webhook: missing/invalid callback token — rejected");
    return NextResponse.json({ error: "Invalid callback URL" }, { status: 401 });
  }

  // 3. The ingest key names the org. An unknown key is rejected outright.
  const org = await db.organization.findUnique({
    where:  { ingestKey: params.ingestKey },
    select: { id: true, whatsappAccount: { select: { phoneNumberId: true } } },
  });
  if (!org) {
    logger.warn({ ip: clientIp(req) }, "Gupshup webhook: unknown ingest key — rejected");
    return NextResponse.json({ error: "Invalid ingest key" }, { status: 401 });
  }

  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = gupshupSchema.safeParse(body);
  if (!parsed.success) {
    logger.warn({ orgId: org.id, errors: parsed.error.flatten() }, "Gupshup webhook: unrecognised payload shape");
    return NextResponse.json({ received: true }); // ack so Gupshup doesn't retry
  }

  const { app, type, payload } = parsed.data;
  const text = payload?.payload?.text;

  // Ignore everything that isn't an inbound user text message (delivery/status/etc).
  if (type !== "message" || payload?.type !== "text" || !payload.source || !text) {
    return NextResponse.json({ received: true });
  }

  // 4. The app name must resolve to the SAME org as the ingestKey. A mismatch
  //    means someone is using their own URL to post another tenant's traffic —
  //    drop it rather than guess which one is right.
  // `app` is optional in Gupshup's payload, and an ABSENT field is not a mismatch.
  // Treating it as one meant that if Gupshup ever stopped sending it, every
  // inbound message was acked with a 200 and thrown away — the customer would
  // simply stop getting replies, with nothing to see. The signed callback URL
  // (key + token) identifies the tenant; the app-name check is defence in depth ON
  // TOP of it. Keep the check when the field is there, log loudly when it is not —
  // and fall back to THIS org's own key below, never to no key at all.
  if (!app) {
    logger.error(
      { orgId: org.id },
      "Gupshup webhook: payload carried no app name — accepting on the ingest key alone; check Gupshup's payload format",
    );
  }

  const claimed = app ? await resolveOrgByBusinessNumberKey(app) : org;
  if (!claimed || claimed.id !== org.id) {
    logger.error(
      { orgId: org.id, resolvedOrgId: claimed?.id ?? null, app },
      "Gupshup webhook: app name does not belong to this ingest key — dropped",
    );
    return NextResponse.json({ received: true }); // ack; never reveal which side mismatched
  }

  // With no app name, use THIS org's own registered key. Passing nothing would
  // leave the handler with no tenant — and an owner command with no tenant must
  // never be resolved by searching every org.
  const businessNumberKey = app ?? org.whatsappAccount?.phoneNumberId;
  if (!businessNumberKey) {
    logger.error({ orgId: org.id }, "Gupshup webhook: no app name and no WhatsApp account on this org — dropped");
    return NextResponse.json({ received: true });
  }

  await handleInboundMessage({
    businessNumberKey,                  // app name, or this org's own key when absent
    fromPhone:         payload.source,  // sender's (lead's) WhatsApp number, E.164
    text,
    providerMessageId: payload.id,
    contextMessageId:  payload.context?.id,
    // Names a lead created from a first-contact message (CTWA / wa.me / QR).
    senderName:        payload.sender?.name ?? null,
    referral:          payload.referral,
  });

  return NextResponse.json({ received: true });
}
