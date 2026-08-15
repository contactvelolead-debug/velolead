/**
 * AES-256-GCM encryption for page access tokens stored in the database.
 *
 * Key is read from TOKEN_ENCRYPTION_KEY (64 hex chars = 32 bytes).
 * Each encrypt() call generates a fresh random IV, so identical plaintexts
 * produce different ciphertexts.
 *
 * Wire format:  ivHex:tagHex:ciphertextHex  (colon-delimited, all hex)
 */
import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { env } from "@/lib/env";

const ALGORITHM = "aes-256-gcm";

function getKey(): Buffer {
  const key = Buffer.from(env.TOKEN_ENCRYPTION_KEY, "hex");
  if (key.length !== 32) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes). " +
        "Generate with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
    );
  }
  return key;
}

export function encryptToken(plaintext: string): string {
  const key  = getKey();
  const iv   = randomBytes(12); // 96-bit IV is the GCM recommendation
  const ciph = createCipheriv(ALGORITHM, key, iv);
  const ct   = Buffer.concat([ciph.update(plaintext, "utf8"), ciph.final()]);
  const tag  = ciph.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${ct.toString("hex")}`;
}

export function decryptToken(ciphertext: string): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 3) throw new Error("decryptToken: invalid ciphertext format");
  const [ivHex, tagHex, ctHex] = parts as [string, string, string];
  const key   = getKey();
  const iv    = Buffer.from(ivHex,  "hex");
  const tag   = Buffer.from(tagHex, "hex");
  const ct    = Buffer.from(ctHex,  "hex");
  const dciph = createDecipheriv(ALGORITHM, key, iv);
  dciph.setAuthTag(tag);
  return dciph.update(ct, undefined, "utf8") + dciph.final("utf8");
}
