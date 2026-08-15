/**
 * Resolve the tenant org for an inbound WhatsApp event BEFORE any lead lookup.
 *
 * Two independent signals:
 *   1. The business phone_number_id in the webhook metadata — resolved against the
 *      org's OWN WhatsAppAccount.phoneNumberId (Step 4). Each org connects its own
 *      business number, so this uniquely identifies the tenant. Returns null when
 *      no org has registered that number (caller MUST fail closed in production).
 *   2. The sender's number matched against per-org owner numbers
 *      (Organization.config.ownerWhatsappNumber). Owner numbers are personal and
 *      per-org, so this resolves the org for owner commands — see findOrgsByOwnerNumber.
 */
import type { PrismaClient } from "@prisma/client";
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";

type OrgRow = { id: string; config: unknown };

/**
 * Provider-agnostic tenant resolution from the canonical "business number key".
 * Each WhatsApp provider identifies the receiving business differently:
 *   • Meta Cloud API  → phone_number_id          (matches WhatsAppAccount.phoneNumberId)
 *   • Gupshup         → the app name / source no. (matches providerConfig.appName /
 *                                                  providerConfig.sourceNumber)
 * Matches the key against any of those, so one resolver serves every provider.
 * Returns null when no org owns that key — the inbound route then FAILS CLOSED
 * rather than guessing across tenants.
 */
export async function resolveOrgByBusinessNumberKey(
  key: string | undefined,
  client: Pick<PrismaClient, "whatsAppAccount"> = db,
): Promise<OrgRow | null> {
  if (!key) return null;
  // findMany, not findFirst. None of these fields carries a DB uniqueness
  // constraint, and a MANUALLY connected Gupshup org lets its owner type any
  // app name — so two orgs can end up sharing one. findFirst would then return
  // whichever row the planner happened to reach first and quietly route one
  // customer's leads into another customer's dashboard.
  //
  // Take 2 rows: enough to detect ambiguity, no more work than taking 1.
  const accounts = await client.whatsAppAccount.findMany({
    where: {
      OR: [
        { phoneNumberId: key },
        { providerConfig: { path: ["appName"], equals: key } },
        { providerConfig: { path: ["sourceNumber"], equals: key } },
      ],
    },
    select: { org: { select: { id: true, config: true } } },
    take: 2,
  });

  if (accounts.length > 1) {
    // FAIL CLOSED. Dropping the message is recoverable — the owner can be told
    // to change their app name. Delivering it to the wrong tenant is not.
    logger.error(
      { key, orgIds: accounts.map((a) => a.org.id) },
      "resolveOrgByBusinessNumberKey: business-number key matches MORE THAN ONE org — refusing to guess",
    );
    return null;
  }

  return accounts[0]?.org ?? null;
}

/**
 * Find org(s) whose owner WhatsApp number equals the (already-normalised) sender.
 * Owner numbers are stored normalised by the org-settings action, so this is an
 * exact JSON match. Usually 0 or 1 row; >1 only if two orgs share an owner number.
 */
export async function findOrgsByOwnerNumber(
  senderNormalized: string,
  client: Pick<PrismaClient, "organization"> = db,
): Promise<OrgRow[]> {
  if (!senderNormalized) return [];
  return client.organization.findMany({
    where:  { config: { path: ["ownerWhatsappNumber"], equals: senderNormalized } },
    select: { id: true, config: true },
  });
}
