/**
 * Meta Lead Ads webhook
 *
 * GET  — answers Meta's hub challenge during subscription setup
 * POST — verifies HMAC signature → extracts leadgen_id/page_id
 *        → enqueues fetch-meta-lead job → returns 200 in < 2 s
 *
 * NOTHING slow (Graph API, LLM, email) happens in this request path.
 * The job retries with exponential backoff if the worker fails.
 */
import { NextRequest, NextResponse } from "next/server";
import { verifySignature }    from "@/sources/meta/verifySignature";
import { parseWebhook }       from "@/sources/meta/parseWebhook";
import { boss, bossReady }    from "@/queue/boss";
import { JOB_NAMES }          from "@/queue/jobs";
import { env }                from "@/lib/env";
import { logger }             from "@/lib/logger";

// ── GET — hub.challenge verification ─────────────────────────────────────────
// Meta sends this once when you subscribe the webhook in the developer portal.
// Return the challenge string verbatim (plain text, not JSON) to confirm ownership.

export async function GET(req: NextRequest) {
  const p = new URL(req.url).searchParams;

  if (
    p.get("hub.mode")         === "subscribe" &&
    p.get("hub.verify_token") === env.META_VERIFY_TOKEN &&
    p.get("hub.challenge")
  ) {
    return new Response(p.get("hub.challenge")!, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  logger.warn(
    { mode: p.get("hub.mode"), token: p.get("hub.verify_token") },
    "Meta webhook: GET challenge failed — wrong token or mode"
  );
  return new Response("Forbidden", { status: 403 });
}

// ── POST — inbound leadgen event ──────────────────────────────────────────────

export async function POST(req: NextRequest) {
  // 1. Read raw body BEFORE parsing — required for HMAC verification
  const rawBody  = await req.text();
  const sigHeader = req.headers.get("x-hub-signature-256") ?? "";

  // 2. Verify signature — reject anything that doesn't match App Secret
  if (!verifySignature(rawBody, sigHeader)) {
    logger.warn({ sigHeader: sigHeader.slice(0, 20) }, "Meta webhook: signature mismatch — rejected");
    return new Response("Unauthorized", { status: 401 });
  }

  // 3. Parse leadgen events (malformed entries are logged and skipped, not thrown)
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { parseWebhook: parse } = await import("@/sources/meta/parseWebhook");
  const events = parse(payload);

  if (events.length === 0) {
    // Could be a page-subscribed ping or an unknown change type — always 200
    return NextResponse.json({ received: true, queued: 0 });
  }

  // 4. Ensure pg-boss is started, then enqueue one job per leadgen event
  await bossReady;

  for (const ev of events) {
    await boss.send(
      JOB_NAMES.FETCH_META_LEAD,
      { leadgenId: ev.leadgenId, pageId: ev.pageId, formId: ev.formId },
      { retryLimit: 5, retryDelay: 30, retryBackoff: true }
    );
    logger.info({ leadgenId: ev.leadgenId, pageId: ev.pageId }, "Meta webhook: job enqueued");
  }

  // 5. Return 200 immediately — the worker does all slow work
  return NextResponse.json({ received: true, queued: events.length });
}
