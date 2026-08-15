"use server";
/**
 * Onboarding server action: save the owner's WhatsApp alert number.
 *
 * This is step 1 of onboarding because it is the difference between the product
 * working as promised and appearing dead: hot-lead alerts resolve their destination
 * from Organization.config.ownerWhatsappNumber, and with it unset they silently fall
 * back to email. Previously the only place to set it was Settings → Organisation,
 * which a new owner had no reason to visit.
 *
 * Writes the SAME config key as updateOrgSettings, normalised the same way, and
 * merges into the existing JSON so nothing else in config is clobbered.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireAdmin, AdminRequiredError } from "@/auth/requireAdmin";
import { db } from "@/db/prisma";
import { normalizeWaNumber } from "@/core/org/ownerNotify";

const schema = z.object({
  ownerWhatsappNumber: z.string().max(20),
});

export async function saveOwnerWhatsappNumber(formData: FormData): Promise<void> {
  let orgId: string;
  try {
    ({ orgId } = await requireAdmin()); // org-wide setting — admins only
  } catch (err) {
    // A non-admin (invited teammate) has nothing to do here; send them onward
    // rather than showing an error for a step that isn't theirs.
    if (err instanceof AdminRequiredError) redirect("/onboarding?step=source");
    throw err;
  }

  const parsed = schema.safeParse({ ownerWhatsappNumber: formData.get("ownerWhatsappNumber") ?? "" });
  const normalised = parsed.success ? normalizeWaNumber(parsed.data.ownerWhatsappNumber) : "";

  // A number that doesn't normalise to a plausible Indian WhatsApp number is
  // rejected back to the form rather than silently stored and never delivered to.
  if (!normalised || normalised.length < 10) {
    redirect("/onboarding?error=bad_number");
  }

  const existing = await db.organization.findUnique({
    where:  { id: orgId },
    select: { config: true },
  });
  const config =
    existing?.config && typeof existing.config === "object" && !Array.isArray(existing.config)
      ? { ...(existing.config as Record<string, unknown>) }
      : {};

  config.ownerWhatsappNumber = normalised;

  await db.organization.update({
    where: { id: orgId },
    data:  { config: config as Prisma.InputJsonValue },
  });

  revalidatePath("/settings/org");
  redirect("/onboarding?step=source");
}
