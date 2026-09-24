/**
 * Removing an agency's client business.
 *
 * A client slot is the agency pricing unit, and nothing could ever give one
 * back. A client that churned, or a duplicate created while testing, held its
 * slot for the life of the account — an agency on a 10-client plan that lost
 * three clients over a year was really on a 7-client plan.
 *
 * Two outcomes, because two situations are genuinely different:
 *
 *   • Nothing was ever captured (no leads, no WhatsApp number, no lead source)
 *     → DELETE the row. This is the duplicate-created-while-testing case, and
 *       there is nothing to preserve. The row is gone and the slot is free.
 *
 *   • It has history → ARCHIVE it. CLAUDE.md's first principle is that a lead is
 *     never dropped, and quietly destroying a few hundred of them behind one
 *     button contradicts that however the button is labelled. The row stays, the
 *     leads stay, the slot is freed.
 *
 * Archiving is not just a flag on a list. An archived client must also:
 *   • leave the agency's BILLING SCOPE, or it keeps consuming the pooled lead
 *     allowance the agency pays for (resolveBillingScope)
 *   • stop accepting inbound leads on its ingest key, or its website form keeps
 *     filing leads into an account nobody is watching, which both loses those
 *     leads and bills the agency for them (activeOrgByIngestKey)
 *
 * Both of those read ACTIVE_CLIENT, the single filter exported here, so there is
 * one definition of "still a client" rather than four that can drift apart.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { db } from "@/db/prisma";

/** Spread into any `where` that means "a client this agency still has". */
export const ACTIVE_CLIENT = { archivedAt: null } as const;

export type RemoveClientOutcome =
  | { kind: "deleted"; name: string }
  | { kind: "archived"; name: string; leads: number };

/**
 * What removing this client would do, without doing it — so the confirmation can
 * say "this deletes it" or "this keeps 42 leads and frees the slot" truthfully
 * rather than warning about data loss that will not happen.
 */
export async function previewRemoveClient(
  clientOrgId: string,
  client: Pick<PrismaClient, "lead" | "leadSource" | "whatsAppAccount"> = db,
): Promise<{ leads: number; hasHistory: boolean }> {
  const [leads, sources, wa] = await Promise.all([
    client.lead.count({ where: { orgId: clientOrgId } }),
    client.leadSource.count({ where: { orgId: clientOrgId } }),
    client.whatsAppAccount.count({ where: { orgId: clientOrgId } }),
  ]);
  return { leads, hasHistory: leads > 0 || sources > 0 || wa > 0 };
}

/**
 * Remove a client from an agency. The caller MUST already have proved, through
 * requireManagedOrg, that this agency manages this client — this function does
 * not re-authorize, it only carries out the decision.
 */
export async function removeClient(
  clientOrgId: string,
  tx: Prisma.TransactionClient | PrismaClient = db,
): Promise<RemoveClientOutcome> {
  const org = await tx.organization.findUnique({
    where:  { id: clientOrgId },
    select: { name: true },
  });
  const name = org?.name ?? "That business";

  const { leads, hasHistory } = await previewRemoveClient(clientOrgId, tx as PrismaClient);

  if (!hasHistory) {
    // Nothing was ever captured, so there is nothing to keep. Events can exist
    // without leads (an org-level log line), and they carry a required orgId, so
    // they go first — otherwise the delete fails on a foreign key.
    await tx.event.deleteMany({ where: { orgId: clientOrgId } });
    await tx.offering.deleteMany({ where: { orgId: clientOrgId } });
    await tx.optOut.deleteMany({ where: { orgId: clientOrgId } });
    await tx.invitation.deleteMany({ where: { orgId: clientOrgId } });
    await tx.organization.delete({ where: { id: clientOrgId } });
    return { kind: "deleted", name };
  }

  await tx.organization.update({
    where: { id: clientOrgId },
    data:  { archivedAt: new Date() },
  });
  return { kind: "archived", name, leads };
}
