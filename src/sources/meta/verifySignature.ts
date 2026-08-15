/**
 * Verifies the X-Hub-Signature-256 header that Meta attaches to every webhook POST.
 *
 * Meta computes: SHA-256 HMAC of the raw request body using your App Secret.
 * We recompute the same HMAC and compare with timingSafeEqual to prevent
 * timing attacks. Any mismatch → reject before touching the payload.
 *
 * IMPORTANT: call this on the RAW body string (before JSON.parse).
 * Parsing first changes whitespace and may break the comparison.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { env } from "@/lib/env";

export function verifySignature(rawBody: string, signatureHeader: string): boolean {
  if (!env.META_APP_SECRET) {
    throw new Error("META_APP_SECRET is not configured");
  }
  if (!signatureHeader.startsWith("sha256=")) return false;

  const expected = Buffer.from(
    "sha256=" +
      createHmac("sha256", env.META_APP_SECRET).update(rawBody).digest("hex")
  );

  const received = Buffer.from(signatureHeader);

  // Buffers must be the same length for timingSafeEqual; a length mismatch
  // also means the signature is wrong.
  if (expected.length !== received.length) return false;

  return timingSafeEqual(expected, received);
}
