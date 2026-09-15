"use server";
import { revalidatePath } from "next/cache";
// ADMIN-only: a lead source's key is what brings leads in. A salesperson changing
// or regenerating it would silently cut the business off from its own leads.
import { requireAdmin } from "@/auth/requireAdmin";
import { db } from "@/db/prisma";
import { Prisma } from "@prisma/client";
import { logger } from "@/lib/logger";

/**
 * Save (or update) the IndiaMART API key in the INDIAMART LeadSource config.
 * Wires into the existing pollIndiaMart flow — the worker reads config.apiKey.
 */
export async function saveIndiaMartKey(formData: FormData): Promise<void> {
  const { orgId } = await requireAdmin();
  const apiKey = (formData.get("apiKey") as string | null)?.trim();
  if (!apiKey) return; // empty submit — no-op

  const existing = await db.leadSource.findFirst({
    where:  { orgId, type: "INDIAMART" },
    select: { id: true, config: true },
  });

  if (existing) {
    const prev = (existing.config ?? {}) as Record<string, unknown>;
    await db.leadSource.update({
      where: { id: existing.id },
      data:  { config: { ...prev, apiKey }, isActive: true },
    });
  } else {
    try {
      await db.leadSource.create({
        data: {
          orgId,
          name:     "IndiaMART Lead Manager",
          type:     "INDIAMART",
          config:   { apiKey },
          isActive: true,
        },
      });
    } catch (err) {
    // P2002 = the partial unique index in 20260829_leadsource_singleton fired,
    // because a concurrent request created this row a moment ago — an impatient
    // double-click is enough. That is not an error to show anybody: re-run the
    // same call and it takes the update path against the row that won.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        logger.info({ orgId }, "saveIndiaMartKey: lost the create race — re-running against the existing row");
        return saveIndiaMartKey(formData);
      }
      throw err;
    }
  }

  revalidatePath("/sources/indiamart");
  revalidatePath("/sources");
}
