/**
 * Shared-secret gate for the inbound SMS / email reply webhooks.
 *
 * Unlike the Meta webhooks (HMAC-signed with the App Secret), MSG91 inbound SMS
 * and forwarded email carry no provider signature we can verify. Left open, an
 * attacker who knows a lead's phone (SMS) or guesses a lead ID (email) could forge
 * "replies" that flip lead status, cancel follow-ups, and trigger billed Claude
 * calls. So we require a secret WE choose (env.INBOUND_REPLY_SECRET) and embed in
 * the webhook URL or a custom header when configuring MSG91 / Resend.
 *
 * Accepted locations (first match wins):
 *   • Header:        X-Velolead-Reply-Secret: <secret>
 *   • Query / path:  ?secret=<secret>           (MSG91's URL is GET with query args)
 *
 * Comparison is timing-safe. FAIL CLOSED: if no secret is configured, every
 * request is rejected — the endpoint is effectively disabled until set.
 */
import { timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";
import { env } from "@/lib/env";

const SECRET_HEADER = "x-velolead-reply-secret";
const SECRET_QUERY  = "secret";

/** Length-safe, timing-safe string compare (mirrors verifySignature.ts). */
function timingSafeStrEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  // timingSafeEqual requires equal length; a length mismatch is also a mismatch.
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Returns true only when the request presents the configured inbound-reply secret.
 * Reads from the X-Velolead-Reply-Secret header, falling back to a `secret` query
 * param. Returns false when the secret is unset (fail closed) or does not match.
 */
export function verifyInboundReplySecret(req: NextRequest): boolean {
  const expected = env.INBOUND_REPLY_SECRET;
  if (!expected) return false; // fail closed — endpoint disabled until configured

  const provided =
    req.headers.get(SECRET_HEADER) ??
    new URL(req.url).searchParams.get(SECRET_QUERY) ??
    "";
  if (!provided) return false;

  return timingSafeStrEqual(provided, expected);
}
