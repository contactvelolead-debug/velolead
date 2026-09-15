"use server";
import { randomBytes } from "crypto";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
// ADMIN-only: a lead source's key is what brings leads in. A salesperson changing
// or regenerating it would silently cut the business off from its own leads.
import { requireAdmin } from "@/auth/requireAdmin";
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";

/**
 * Activate the Google Ads connector for the caller's org.
 * Creates the GOOGLE_ADS LeadSource with a freshly generated googleKey — the
 * shared key the owner pastes into Google Ads' lead-form webhook settings and
 * that /api/webhooks/google/[ingestKey] validates against. Re-activating an
 * existing source keeps the key (rotating it would silently break a webhook
 * already configured in Google Ads — use regenerateGoogleKey for that).
 */
export async function enableGoogleAds(): Promise<void> {
  const { orgId } = await requireAdmin();

  const existing = await db.leadSource.findFirst({
    where:  { orgId, type: "GOOGLE_ADS" },
    select: { id: true, config: true },
  });

  if (existing) {
    const prev = (existing.config ?? {}) as Record<string, unknown>;
    await db.leadSource.update({
      where: { id: existing.id },
      data: {
        isActive: true,
        // Only mint a key if one was never set — never rotate on re-activate.
        config: (typeof prev.googleKey === "string" && prev.googleKey
          ? prev
          : { ...prev, googleKey: newKey() }) as Prisma.InputJsonObject,
      },
    });
  } else {
    try {
      await db.leadSource.create({
        data: {
          orgId,
          name:     "Google Ads",
          type:     "GOOGLE_ADS",
          config:   { googleKey: newKey() },
          isActive: true,
        },
      });
    } catch (err) {
    // P2002 = the partial unique index in 20260829_leadsource_singleton fired,
    // because a concurrent request created this row a moment ago — an impatient
    // double-click is enough. That is not an error to show anybody: re-run the
    // same call and it takes the update path against the row that won.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        logger.info({ orgId }, "enableGoogleAds: lost the create race — re-running against the existing row");
        return enableGoogleAds();
      }
      throw err;
    }
  }

  revalidatePath("/sources/google");
  revalidatePath("/sources");
}

/**
 * Rotate the webhook key. The old key stops working immediately — the owner
 * must paste the new one into Google Ads.
 */
export async function regenerateGoogleKey(): Promise<void> {
  const { orgId } = await requireAdmin();

  const existing = await db.leadSource.findFirst({
    where:  { orgId, type: "GOOGLE_ADS" },
    select: { id: true, config: true },
  });
  if (!existing) return; // nothing to rotate — Activate creates the first key

  const prev = (existing.config ?? {}) as Record<string, unknown>;
  await db.leadSource.update({
    where: { id: existing.id },
    data:  { config: { ...prev, googleKey: newKey() } },
  });

  revalidatePath("/sources/google");
  revalidatePath("/sources");
}

function newKey(): string {
  return randomBytes(16).toString("hex"); // 32 hex chars — easy to paste, hard to guess
}
