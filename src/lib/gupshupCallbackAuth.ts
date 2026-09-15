/**
 * The credential on a per-org Gupshup callback URL.
 *
 * The ingest key in the URL identifies the org but is NOT a secret: every
 * website widget embeds it, so anyone who opens a customer's page source has it.
 * With the key alone, a forged inbound message "from" the owner's number would
 * run as an owner command — marking leads won/lost, or relaying text to that
 * business's leads from its own WhatsApp number.
 *
 * The callback URL therefore also carries
 *   t = HMAC-SHA256(INBOUND_REPLY_SECRET, "gupshup-callback:" + ingestKey)
 * which appears only on that business's own settings page (and is set directly on
 * the Gupshup app by the partner flow). It is per-org — one customer's URL proves
 * nothing about another's — and needs no database column.
 *
 * Rotating the ingest key changes the token, as intended. Rotating
 * INBOUND_REPLY_SECRET changes EVERY token, so every connected Gupshup app would
 * need its callback URL re-pasted — treat that secret as fixed once live.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { env } from "@/lib/env";

const PURPOSE = "gupshup-callback:";

/** The token for one org's callback URL. Empty when no secret is configured. */
export function gupshupCallbackToken(ingestKey: string): string {
  const secret = env.INBOUND_REPLY_SECRET;
  if (!secret) return "";
  return createHmac("sha256", secret).update(PURPOSE + ingestKey).digest("hex").slice(0, 40);
}

/** Timing-safe check. Fails closed when the secret or the token is missing. */
export function verifyGupshupCallbackToken(ingestKey: string, token: string | null | undefined): boolean {
  const expected = gupshupCallbackToken(ingestKey);
  if (!expected || !token) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
