/**
 * Verify a Svix-signed webhook (Resend signs its webhooks with Svix).
 *
 * Per Svix's manual-verification spec:
 *   signed content = `${svix-id}.${svix-timestamp}.${raw body}`
 *   key            = base64-decode(secret without its "whsec_" prefix)
 *   signature      = base64(HMAC-SHA256(key, signed content))
 *   svix-signature = space-separated list like "v1,<sig> v1,<sig2>"
 *
 * Must run on the RAW body, before any JSON parsing. A timestamp outside the
 * tolerance is rejected so a captured delivery cannot be replayed later.
 */
import { createHmac, timingSafeEqual } from "crypto";

export const SVIX_TOLERANCE_SECONDS = 5 * 60;

export function verifySvixSignature(input: {
  secret:     string;
  id:         string | null;
  timestamp:  string | null;
  signature:  string | null;
  body:       string;
  nowSeconds?: number;
}): boolean {
  const { secret, id, timestamp, signature, body } = input;
  if (!secret || !id || !timestamp || !signature) return false;

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > SVIX_TOLERANCE_SECONDS) return false;

  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret, "base64");
  if (key.length === 0) return false;

  const expected = Buffer.from(
    createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64"),
  );

  return signature.split(" ").some((entry) => {
    const comma = entry.indexOf(",");
    if (comma < 0 || entry.slice(0, comma) !== "v1") return false;
    const got = Buffer.from(entry.slice(comma + 1));
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}
