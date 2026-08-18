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

/**
 * Onboarding step 2: what this business actually does.
 *
 * Without it every AI message falls back to the generic profile — the assistant
 * asks "what exactly are you looking for?" and, with an empty catalog, cannot
 * answer a single question about price, product or timeline. The pipeline
 * "works", so nothing errors and nothing warns; the owner just concludes the AI
 * is weak. That is the most expensive kind of failure because it is invisible.
 *
 * Asked during onboarding rather than left to Settings, because a new owner has
 * no reason to visit Settings before their first lead arrives — and by then the
 * generic conversation has already happened.
 *
 * Writes the SAME config.business keys as updateOrgSettings and MERGES, so an
 * org that already has FAQs, policies or a category keeps them.
 */
const businessSchema = z.object({
  businessDescription: z.string().max(400),
  qualifyingTopics:    z.string().max(1200),
});

/** Matches MAX_QUALIFYING_TOPICS in core/org/businessProfile.ts. */
const MAX_TOPICS = 6;

export async function saveBusinessProfile(formData: FormData): Promise<void> {
  let orgId: string;
  try {
    ({ orgId } = await requireAdmin()); // org-wide setting — admins only
  } catch (err) {
    if (err instanceof AdminRequiredError) redirect("/onboarding?step=source");
    throw err;
  }

  const parsed = businessSchema.safeParse({
    businessDescription: formData.get("businessDescription") ?? "",
    qualifyingTopics:    formData.get("qualifyingTopics") ?? "",
  });

  const description = parsed.success ? parsed.data.businessDescription.trim() : "";
  const topics = parsed.success
    ? parsed.data.qualifyingTopics.split("\n").map((t) => t.trim()).filter(Boolean).slice(0, MAX_TOPICS)
    : [];

  // Blank is allowed — this step is skippable, and a blank submit means "skip".
  // Only write when there is something to write, so skipping never clears an
  // existing profile.
  if (description || topics.length) {
    const existing = await db.organization.findUnique({
      where:  { id: orgId },
      select: { config: true },
    });
    const config =
      existing?.config && typeof existing.config === "object" && !Array.isArray(existing.config)
        ? { ...(existing.config as Record<string, unknown>) }
        : {};

    const business =
      config.business && typeof config.business === "object" && !Array.isArray(config.business)
        ? { ...(config.business as Record<string, unknown>) }
        : {};

    if (description) business.description = description;
    if (topics.length) business.qualifyingTopics = topics;
    config.business = business;

    await db.organization.update({
      where: { id: orgId },
      data:  { config: config as Prisma.InputJsonValue },
    });
  }

  revalidatePath("/settings/org");
  redirect("/onboarding?step=source");
}
