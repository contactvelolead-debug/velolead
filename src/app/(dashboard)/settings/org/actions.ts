"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomUUID } from "crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireAdmin, AdminRequiredError } from "@/auth/requireAdmin";
import { requireManagedOrg, ManagedOrgAccessError } from "@/auth/requireManagedOrg";
import { db } from "@/db/prisma";
import { normalizeWaNumber } from "@/core/org/ownerNotify";

const settingsSchema = z.object({
  name:                z.string().min(1).max(100),
  language:            z.enum(["EN", "HI", "HINGLISH"]),
  ownerWhatsappNumber: z.string().max(20).optional(),
  businessDescription: z.string().max(400).optional(),
  qualifyingTopics:    z.string().max(1200).optional(), // one topic per line (≤6)
  category:            z.string().max(80).optional(),
  policies:            z.string().max(2000).optional(),
  faqs:                z.string().max(4000).optional(), // one per line: "Question | Answer"
  priceDisclosure:     z.string().optional(),           // Toggle hidden input: "on" | "off"
});

const MAX_QUALIFYING_TOPICS = 6;

/** Parse the FAQ textarea — one per line as "Question | Answer". */
function parseFaqs(raw: string): { q: string; a: string }[] {
  return raw
    .split("\n")
    .map((line) => {
      const idx = line.indexOf("|");
      if (idx === -1) return null;
      const q = line.slice(0, idx).trim();
      const a = line.slice(idx + 1).trim();
      return q && a ? { q, a } : null;
    })
    .filter((f): f is { q: string; a: string } => f !== null)
    .slice(0, 50);
}

export async function updateOrgSettings(formData: FormData): Promise<void> {
  // ADMIN-only. `targetOrgId` (a hidden field) lets an agency edit one of ITS
  // clients — requireManagedOrg proves the parent link, so a forged id in the
  // form post matches no row and is rejected rather than widening access.
  const targetOrgId = formData.get("targetOrgId");
  const { orgId, managed } = await requireManagedOrg(
    typeof targetOrgId === "string" && targetOrgId ? targetOrgId : undefined,
  );

  const parsed = settingsSchema.safeParse({
    name:                formData.get("name"),
    language:            formData.get("language"),
    ownerWhatsappNumber: formData.get("ownerWhatsappNumber") ?? undefined,
    businessDescription: formData.get("businessDescription") ?? undefined,
    qualifyingTopics:    formData.get("qualifyingTopics") ?? undefined,
    category:            formData.get("category") ?? undefined,
    policies:            formData.get("policies") ?? undefined,
    faqs:                formData.get("faqs") ?? undefined,
    priceDisclosure:     formData.get("priceDisclosure") ?? undefined,
  });
  if (!parsed.success) {
    // Was a bare `return`, on the assumption that browser validation makes this
    // unreachable. It is not: the agency's per-client form renders a focused
    // subset of these fields, a paste can defeat a pattern attribute, and any
    // client without HTML5 validation posts straight through. The owner then
    // pressed Save, saw the page come back unchanged, and believed it saved.
    // Redirect with a reason, the same way success redirects with ?saved=1.
    redirect(
      (managed ? `/agency/client/${orgId}/settings` : "/settings/org") + "?error=invalid",
    );
  }

  // Merge into the existing JSON config so routing / followUp settings survive.
  const existing = await db.organization.findUnique({
    where:  { id: orgId },
    select: { config: true },
  });
  const config =
    existing?.config && typeof existing.config === "object" && !Array.isArray(existing.config)
      ? { ...(existing.config as Record<string, unknown>) }
      : {};

  // ── Only touch what the form actually submitted ───────────────────────────
  // This action serves two forms: the full owner settings page, and the agency's
  // per-client page, which renders a focused subset. An ABSENT field must be
  // left alone — treating it as "cleared" would silently wipe a client's FAQs,
  // policies and price-disclosure flag every time an agency saved their number.
  // A field that IS present but empty still clears, which is what the owner
  // pressing "save" on a blanked input means.
  const submitted = (field: string) => formData.has(field);

  if (submitted("ownerWhatsappNumber")) {
    const normalised = normalizeWaNumber(parsed.data.ownerWhatsappNumber ?? "");

    // The owner number cannot BE the business number. WhatsApp will not deliver
    // a message from a number to itself, so every hot-lead alert, every nudge
    // and every appointment confirmation would fail — and the owner could never
    // reply "won"/"lost" either, because messaging yourself does not produce an
    // inbound webhook. Nothing downstream can detect this; the org simply looks
    // configured and is silently deaf. It is an easy mistake for an agency
    // setting up a client who only has one number, so it is refused here.
    if (normalised) {
      const wa = await db.whatsAppAccount.findUnique({
        where:  { orgId },
        select: { displayPhoneNumber: true, providerConfig: true },
      });
      const cfg = wa?.providerConfig && typeof wa.providerConfig === "object" && !Array.isArray(wa.providerConfig)
        ? (wa.providerConfig as Record<string, unknown>)
        : null;
      const businessNumbers = [
        wa?.displayPhoneNumber,
        typeof cfg?.sourceNumber === "string" ? cfg.sourceNumber : null,
      ]
        .map((n) => normalizeWaNumber(n ?? ""))
        .filter(Boolean);

      if (businessNumbers.includes(normalised)) {
        redirect(
          (managed ? `/agency/client/${orgId}/settings` : "/settings/org") + "?error=owner_is_business",
        );
      }
    }

    if (normalised) config.ownerWhatsappNumber = normalised;
    else delete config.ownerWhatsappNumber; // cleared → fall back to env default
  }

  // ── Business profile + knowledge (makes the AI work for any vertical) ─────
  // Preserve any existing business sub-keys this form doesn't manage.
  const existingBusiness =
    config.business && typeof config.business === "object" && !Array.isArray(config.business)
      ? { ...(config.business as Record<string, unknown>) }
      : {};
  const business: Record<string, unknown> = { ...existingBusiness };

  /** Set the key when the value is truthy, clear it when explicitly emptied. */
  const applyField = (field: string, key: string, value: unknown, keep: boolean) => {
    if (!submitted(field)) return;
    if (keep) business[key] = value;
    else delete business[key];
  };

  const description = (parsed.data.businessDescription ?? "").trim();
  const topics = (parsed.data.qualifyingTopics ?? "")
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, MAX_QUALIFYING_TOPICS);
  const category = (parsed.data.category ?? "").trim();
  const policies = (parsed.data.policies ?? "").trim();
  const faqs = parseFaqs(parsed.data.faqs ?? "");

  applyField("businessDescription", "description",       description, Boolean(description));
  applyField("qualifyingTopics",    "qualifyingTopics",  topics,      topics.length > 0);
  applyField("category",            "category",          category,    Boolean(category));
  applyField("policies",            "policies",          policies,    Boolean(policies));
  applyField("faqs",                "faqs",              faqs,        faqs.length > 0);
  // Toggle defaults ON; only persist the flag when the owner turns it OFF.
  applyField("priceDisclosure",     "priceDisclosure",   false,       parsed.data.priceDisclosure === "off");

  if (Object.keys(business).length) config.business = business;
  else delete config.business; // fully cleared → fall back to generic defaults

  await db.organization.update({
    where: { id: orgId },
    data:  {
      name:     parsed.data.name,
      language: parsed.data.language,
      config:   config as Prisma.InputJsonValue,
    },
  });

  revalidatePath("/"); // layout reads org.name for display
  redirect(managed ? `/agency/client/${orgId}/settings?saved=1` : "/settings/org?saved=1");
}

/**
 * Rotate an org's ingest key. ADMIN-only: it instantly invalidates every website,
 * widget and inbound-webhook integration pointing at the old one.
 *
 * `targetOrgId` lets an AGENCY rotate one of ITS clients' keys. That is not a
 * convenience — it is the only way the key can ever be rotated for a client at
 * all. A client org created through the agency API has NO users, so nobody can
 * sign in as it, and this action previously took the caller's own org. The key is
 * the credential on that client's Gupshup webhook URL, so without this a leaked
 * client key was permanent.
 *
 * requireManagedOrg re-proves the agency to client link server-side, exactly as
 * every other cross-org write here does; a forged id matches no row.
 */
export async function rotateIngestKey(
  targetOrgId?: string,
): Promise<{ ingestKey: string } | { error: string }> {
  let orgId: string;
  let managed = false;
  try {
    ({ orgId, managed } = await requireManagedOrg(targetOrgId));
  } catch (err) {
    if (err instanceof AdminRequiredError)      return { error: "Only admins can rotate the ingest key." };
    if (err instanceof ManagedOrgAccessError)   return { error: "That business isn't yours to manage." };
    throw err;
  }

  const newKey = randomUUID();
  await db.organization.update({
    where: { id: orgId },
    data:  { ingestKey: newKey },
  });
  revalidatePath(managed ? `/agency/client/${orgId}/settings` : "/settings/org");
  return { ingestKey: newKey };
}
