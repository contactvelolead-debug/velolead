/**
 * Per-org WhatsApp credentials resolver (multi-tenant sending foundation).
 *
 * Each org stores its OWN WhatsApp Cloud API credentials in the WhatsAppAccount
 * table (one row per org, accessToken encrypted at rest). This resolver loads that
 * row — scoped to a single orgId — decrypts the token, and returns ready-to-use
 * creds, or null when the org has not connected WhatsApp.
 *
 * Mirrors the per-org-config-wins pattern of ownerNotify.ts: the org's own row is
 * the source of truth; callers fall back to system defaults only when this is null.
 * NOTHING is sent or fetched here — it is a pure read + decrypt.
 */
import { db } from "@/db/prisma";
import { decryptToken } from "@/lib/tokenCrypto";
import { logger } from "@/lib/logger";

export interface OrgWhatsAppCreds {
  phoneNumberId:      string;
  accessToken:        string; // decrypted plaintext — never log or persist this
  wabaId:             string | null;
  displayPhoneNumber: string | null;
  mode:               string; // "cloud_api" | "coexistence"
  templates:          unknown; // { leadReply, followUp, ownerAlert } names, or null
  templateLanguage:   string;
  provider:           string;  // send transport: "meta_cloud" (default) | BSP key
  providerConfig:     unknown; // BSP-specific non-secret config, or null for meta_cloud
}

/**
 * Load and decrypt an org's WhatsApp credentials. Org-scoped by orgId — never
 * reads another org's row.
 *
 * Returns null when:
 *   • the org has no WhatsAppAccount row, OR
 *   • the stored token fails to decrypt (corrupt/old key) — logged, not thrown,
 *     so the caller can safely fall back to the system number.
 */
export async function getOrgWhatsAppCreds(orgId: string): Promise<OrgWhatsAppCreds | null> {
  const account = await db.whatsAppAccount.findUnique({
    where: { orgId }, // strict per-org scoping
  });
  if (!account) return null;

  let accessToken: string;
  try {
    accessToken = decryptToken(account.accessTokenEnc);
  } catch (err) {
    logger.error(
      { orgId, err: String(err) },
      "getOrgWhatsAppCreds: failed to decrypt WhatsApp access token — treating as not connected",
    );
    // Mark the connection broken so the owner is TOLD. Returning null alone made
    // every send fail with "no contactable channel" while the settings page still
    // showed a healthy connection — the one place they would look said nothing was
    // wrong. "needs_reconnect" already drives a critical banner and a Reconnect
    // button, so this reuses the path built for exactly this situation.
    await db.whatsAppAccount
      .update({ where: { orgId }, data: { status: "needs_reconnect" } })
      .catch(() => undefined); // best-effort: the null return below is what matters
    return null;
  }

  return {
    phoneNumberId:      account.phoneNumberId,
    accessToken,
    wabaId:             account.wabaId,
    displayPhoneNumber: account.displayPhoneNumber,
    mode:               account.mode,
    templates:          account.templates ?? null,
    templateLanguage:   account.templateLanguage,
    provider:           account.provider,
    providerConfig:     account.providerConfig ?? null,
  };
}
