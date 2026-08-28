/**
 * Razorpay subscription webhook handler
 *
 * ── Critical security properties ────────────────────────────────────────────
 *
 * 1. RAW BODY FIRST: We call req.text() before anything else. In Next.js App
 *    Router there is no global body parser, but the body stream can only be
 *    consumed once — calling req.json() first would make the raw bytes
 *    unavailable for HMAC verification. We must read raw → verify → parse.
 *
 * 2. SIGNATURE VERIFICATION: Every request is verified with HMAC-SHA256 of
 *    the raw body using RAZORPAY_WEBHOOK_SECRET (set in Razorpay dashboard →
 *    Settings → Webhooks). Requests that fail verification are rejected with
 *    401 before any payload inspection.
 *
 * 3. PLAN DATA FROM NOTES: planKey is read from subscription.notes (which we
 *    set at subscription-creation time). We never read plan info from the
 *    event payload's plan_id and never trust client-supplied data.
 *
 * 4. IDEMPOTENCY: We insert the Razorpay event ID into ProcessedWebhookEvent
 *    before processing. A unique-constraint violation means we already handled
 *    this event — we return 200 immediately without re-processing.
 */
import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { Prisma } from "@prisma/client";
import { env } from "@/lib/env";
import { db } from "@/db/prisma";
import { reportError } from "@/lib/reportError";
import { logger } from "@/lib/logger";
import { handleSubscriptionEvent } from "@/core/billing/handleSubscriptionEvent";

export const dynamic = "force-dynamic";

// ── Signature verification ─────────────────────────────────────────────────────

function verifyRazorpaySignature(rawBody: string, sigHeader: string): boolean {
  if (!env.RAZORPAY_WEBHOOK_SECRET) {
    throw new Error("RAZORPAY_WEBHOOK_SECRET is not configured");
  }

  const expectedHex = createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");

  // Compare utf-8 representations of the hex strings in constant time.
  const a = Buffer.from(expectedHex);
  const b = Buffer.from(sigHeader);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// ── Handler ────────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  // ── Step 1: Read raw body BEFORE any JSON parsing ─────────────────────────
  // This is the single most important line in this file. Never replace with
  // req.json() — that discards the raw bytes needed for HMAC verification.
  const rawBody = await req.text();

  const sigHeader = req.headers.get("x-razorpay-signature") ?? "";
  // Event ID from Razorpay header — used as idempotency key.
  const eventId = req.headers.get("x-razorpay-event-id") ?? "";

  // ── Step 2: Verify signature ───────────────────────────────────────────────
  let verified: boolean;
  try {
    verified = verifyRazorpaySignature(rawBody, sigHeader);
  } catch (err) {
    logger.error({ err }, "razorpay/webhook: signature check threw — misconfigured secret");
    return new Response("Internal Server Error", { status: 500 });
  }

  if (!verified) {
    logger.warn(
      { sigHeader: sigHeader.slice(0, 10) + "…" },
      "razorpay/webhook: signature mismatch — rejected",
    );
    return new Response("Unauthorized", { status: 401 });
  }

  // ── Step 3: Parse JSON from the already-read raw body ─────────────────────
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response("Bad Request: invalid JSON", { status: 400 });
  }

  const event = (payload as { event?: string }).event ?? "";

  // Only handle subscription lifecycle events; acknowledge everything else.
  if (!event.startsWith("subscription.")) {
    return NextResponse.json({ received: true, handled: false });
  }

  // ── Step 4: Idempotency — insert event ID before processing ───────────────
  // If the event was already processed (Razorpay retried after a timeout),
  // the unique-constraint violation tells us to skip without re-processing.
  if (eventId) {
    try {
      await db.processedWebhookEvent.create({
        data: { id: eventId, source: "razorpay" },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        // Duplicate — already handled.
        logger.info({ eventId, event }, "razorpay/webhook: duplicate event ignored");
        return NextResponse.json({ received: true, duplicate: true });
      }
      throw err;
    }
  } else {
    // No event ID header (older Razorpay webhook format). Log and proceed —
    // we can't guarantee idempotency but we also can't reject a valid event.
    logger.warn({ event }, "razorpay/webhook: no x-razorpay-event-id header");
  }

  // ── Step 5: Process the event ─────────────────────────────────────────────
  try {
    await handleSubscriptionEvent(payload as Parameters<typeof handleSubscriptionEvent>[0], eventId);
  } catch (err) {
    logger.error({ eventId, event, err }, "razorpay/webhook: handler threw");
    // Return 500 so Razorpay retries. The idempotency row prevents double-processing
    // once the handler eventually succeeds.
    if (eventId) {
      // Roll back the idempotency row so the retry can re-insert it and actually
      // run. If THIS fails the row survives, every retry sees the event as
      // already processed and skips it, and a real billing event — a payment, a
      // cancellation — is never applied. Swallowing that made it invisible, so
      // escalate: the row has to be removed by hand for the retry to work.
      try {
        await db.processedWebhookEvent.delete({ where: { id: eventId } });
      } catch (rollbackErr) {
        reportError(rollbackErr, {
          route: "razorpay/webhook",
          eventId,
          event,
          alert: "idempotency-rollback-failed",
          impact: "Razorpay will retry, see this event as already processed, and skip it. Delete the ProcessedWebhookEvent row to let the retry through.",
        });
      }
    }
    return new Response("Internal Server Error", { status: 500 });
  }

  return NextResponse.json({ received: true, handled: true, event });
}
