"use server";
import { revalidatePath } from "next/cache";
// ADMIN-only: a lead source's key is what brings leads in. A salesperson changing
// or regenerating it would silently cut the business off from its own leads.
import { requireAdmin } from "@/auth/requireAdmin";
import { db } from "@/db/prisma";
import { Prisma } from "@prisma/client";
import { logger } from "@/lib/logger";

/**
 * Activate the Email-to-Lead source for the caller's org.
 * The forwarding address is derived from org.ingestKey, so there is nothing to
 * configure — activating just creates (or re-enables) the EMAIL_INBOX LeadSource
 * row that the /api/webhooks/lead-email endpoint uses for attribution.
 */
export async function enableEmailInbox(): Promise<void> {
  const { orgId } = await requireAdmin();

  const existing = await db.leadSource.findFirst({
    where:  { orgId, type: "EMAIL_INBOX" },
    select: { id: true },
  });

  if (existing) {
    await db.leadSource.update({
      where: { id: existing.id },
      data:  { isActive: true },
    });
  } else {
    try {
      await db.leadSource.create({
        data: {
          orgId,
          name:     "Email-to-Lead",
          type:     "EMAIL_INBOX",
          // Non-empty so the /sources status logic reads it as Live, plus a useful fact.
          config:   { enabledAt: new Date().toISOString() },
          isActive: true,
        },
      });
    } catch (err) {
    // P2002 = the partial unique index in 20260829_leadsource_singleton fired,
    // because a concurrent request created this row a moment ago — an impatient
    // double-click is enough. That is not an error to show anybody: re-run the
    // same call and it takes the update path against the row that won.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        logger.info({ orgId }, "enableEmailInbox: lost the create race — re-running against the existing row");
        return enableEmailInbox();
      }
      throw err;
    }
  }

  revalidatePath("/sources/email");
  revalidatePath("/sources");
}
