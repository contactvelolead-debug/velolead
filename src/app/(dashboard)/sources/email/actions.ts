"use server";
import { revalidatePath } from "next/cache";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";

/**
 * Activate the Email-to-Lead source for the caller's org.
 * The forwarding address is derived from org.ingestKey, so there is nothing to
 * configure — activating just creates (or re-enables) the EMAIL_INBOX LeadSource
 * row that the /api/webhooks/lead-email endpoint uses for attribution.
 */
export async function enableEmailInbox(): Promise<void> {
  const { orgId } = await requireOrg();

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
  }

  revalidatePath("/sources/email");
  revalidatePath("/sources");
}
