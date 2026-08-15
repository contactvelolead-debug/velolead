"use server";
import { revalidatePath } from "next/cache";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";

/**
 * Save (or update) the IndiaMART API key in the INDIAMART LeadSource config.
 * Wires into the existing pollIndiaMart flow — the worker reads config.apiKey.
 */
export async function saveIndiaMartKey(formData: FormData): Promise<void> {
  const { orgId } = await requireOrg();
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
    await db.leadSource.create({
      data: {
        orgId,
        name:     "IndiaMART Lead Manager",
        type:     "INDIAMART",
        config:   { apiKey },
        isActive: true,
      },
    });
  }

  revalidatePath("/sources/indiamart");
  revalidatePath("/sources");
}
