/**
 * Inbound WhatsApp messages from Gupshup, scoped to ONE org.
 *
 * Configure in Gupshup → your WhatsApp app → Webhooks → Callback URL:
 *   https://<app>/api/webhooks/gupshup/<that org's ingestKey>/<signed token>
 *   (copy it from Settings → Channels — never assemble it by hand)
 *
 * The token lives in the PATH, not a ?query. Gupshup's docs say nothing about
 * whether a callback URL's query string survives delivery, and if it were ever
 * dropped every reply would be rejected with nothing visible to anyone. A path
 * segment is part of the URL itself and cannot be lost that way. The older
 * `?t=` form is still accepted so a URL copied before the change keeps working.
 *
 * ── Why this is per-org and signed ───────────────────────────────────────────
 * A deployment-wide shared secret cannot separate tenants: anyone holding it
 * could post another customer's traffic. The ingest key names the org but is
 * PUBLIC (every website widget embeds it), so on its own it is not a
 * credential — a forged message "from" the owner would run as an owner command.
 * The URL therefore also carries HMAC(INBOUND_REPLY_SECRET, key), shown only on
 * the business's own settings page. See src/lib/gupshupCallbackAuth.ts.
 *
 * Defence in depth: the key says which org the caller claims to be, and the
 * Gupshup app name independently resolves the tenant. If those two disagree the
 * message is dropped rather than delivered to either.
 *
 * Fast path (< 2 s): resolve → parse → handleInboundMessage → 200. All slow work
 * (Claude classification) is enqueued and runs in the worker.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleInboundMessage } from "@/core/leads/handleInboundMessage";
import { ACTIVE_CLIENT } from "@/core/org/clientLifecycle";
import { resolveOrgByBusinessNumberKey } from "@/core/org/resolveOrg";
import { db } from "@/db/prisma";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";
import { verifyGupshupCallbackToken } from "@/lib/gupshupCallbackAuth";
import { inboundContent } from "@/sources/whatsapp/inboundContent";
import { recordDeliveryFailure } from "@/core/leads/recordDeliveryFailure";
import { reportError } from "@/lib/reportError";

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
      gsId:    z.string().optional(), // Gupshup's own id: what a send returned to us
      source:  z.string().optional(),
      type:    z.string().optional(), // "text" | "image" | "location" | …
      payload: z.object({
        text:    z.string().optional(),
        title:   z.string().optional(), // tapped button or list row
        caption: z.string().optional(),
        code:    z.unknown().optional(),
        reason:  z.unknown().optional(),
      }).passthrough().optional(),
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

export async function handleGupshupInbound(
  req: NextRequest,
  ingestKey: string,
  token: string | null | undefined,
): Promise<NextResponse> {
  // 1. Rate-limit per key + IP, BEFORE any DB write.
  const rl = await rateLimit(`reply-wa-gs:${ingestKey}:${clientIp(req)}`, RATE_LIMIT, RATE_WINDOW_SECONDS);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  // 2. The signed token, checked before any database read. The ingest key alone
  //    is public and grants nothing.
  if (!verifyGupshupCallbackToken(ingestKey, token)) {
    logger.warn({ ip: clientIp(req) }, "Gupshup webhook: missing/invalid callback token — rejected");
    return NextResponse.json({ error: "Invalid callback URL" }, { status: 401 });
  }

  // 3. The ingest key names the org. An unknown key is rejected outright.
  const org = await db.organization.findFirst({
    // An archived client accepts nothing further — see clientLifecycle.
    where:  { ingestKey, ...ACTIVE_CLIENT },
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

  // A message WhatsApp could not deliver. Scoped to the org in the signed URL, so a
  // receipt can only ever mark that org's own messages. Only an ack can come of it:
  // no lead hangs on this, so a failure here must not make Gupshup redeliver.
  if (type === "message-event" && payload?.type === "failed") {
    try {
      await recordDeliveryFailure({
        orgId:      org.id,
        messageIds: [payload.gsId, payload.id],
        code:       payload.payload?.code,
        reason:     payload.payload?.reason,
      });
    } catch (err) {
      reportError(err, { route: "webhooks/gupshup", orgId: org.id, impact: "A failed delivery was not marked on its lead." });
    }
    return NextResponse.json({ received: true });
  }

  // Ignore everything that isn't an inbound user message (status events etc).
  if (type !== "message" || !payload?.type || !payload.source) {
    return NextResponse.json({ received: true });
  }
  const content = inboundContent(payload.type, payload.payload?.text ?? payload.payload?.title, payload.payload?.caption);
  if (!content) return NextResponse.json({ received: true });

  // 4. The app name must resolve to the SAME org as the ingest key. A mismatch
  //    means someone is using their own URL to post another tenant's traffic —
  //    drop it rather than guess which one is right.
  // `app` is optional in Gupshup's payload, and an ABSENT field is not a mismatch.
  // Treating it as one meant that if Gupshup ever stopped sending it, every
  // inbound message was acked with a 200 and thrown away. The signed callback URL
  // (key + token) identifies the tenant; the app-name check is defence in depth ON
  // TOP of it. Keep the check when the field is there, log loudly when it is not —
  // and fall back to THIS org's own key below, never to no key at all.
  if (!app) {
    logger.error(
      { orgId: org.id },
      "Gupshup webhook: payload carried no app name — accepting on the signed URL alone; check Gupshup's payload format",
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
    text:              content.text,
    nonText:           content.nonText,
    providerMessageId: payload.id,
    contextMessageId:  payload.context?.id,
    // Names a lead created from a first-contact message (CTWA / wa.me / QR).
    senderName:        payload.sender?.name ?? null,
    referral:          payload.referral,
  });

  return NextResponse.json({ received: true });
}
