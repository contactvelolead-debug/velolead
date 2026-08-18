"use server";
/**
 * CRUD server actions for the per-org Offering catalog — the business "menu" the
 * AI reads from. All three actions are:
 *   • ADMIN-gated  — only an org admin may mutate the catalog.
 *   • orgId-scoped — orgId is ALWAYS resolved server-side, NEVER taken from the
 *                    client, and every write is constrained by orgId so one org
 *                    can never touch another org's rows.
 *
 * priceText is owner-entered free text and stored verbatim — it is never derived
 * or generated. The AI may only ever repeat what the owner typed here.
 *
 * ── Agency-managed clients ───────────────────────────────────────────────────
 * Each action takes an optional targetOrgId so an agency can manage a CLIENT
 * org's catalog. This is not a convenience: a CLIENT org is created with no user
 * (see /api/agency/clients), so the client business can never log in and build
 * its own catalog. Without this the agency's clients would run with an EMPTY
 * catalog and the AI's grounding — the thing that stops it inventing products
 * and prices — would be switched off for every one of them.
 *
 * requireManagedOrg re-verifies the agency→client parent link server-side, so a
 * forged id matches no row and is rejected rather than widening access.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AdminRequiredError } from "@/auth/requireAdmin";
import { requireManagedOrg, ManagedOrgAccessError } from "@/auth/requireManagedOrg";
import { db } from "@/db/prisma";
// Imported, never re-exported: a "use server" module may only export async functions.
import { OFFERING_KINDS } from "./offeringKinds";


type ActionResult = { ok?: boolean; error?: string; id?: string };

const baseSchema = z.object({
  name:        z.string().trim().min(1, "Name is required").max(120),
  kind:        z.enum(OFFERING_KINDS),
  description: z.string().trim().max(1000).optional(),
  priceText:   z.string().trim().max(120).optional(),
  options:     z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  active:      z.boolean(),
});

const createSchema = baseSchema;
const updateSchema = baseSchema.extend({ id: z.string().min(1).max(40) });
const deleteSchema = z.object({ id: z.string().min(1).max(40) });

/** Normalises an optional list to a clean string[] (drops blanks, caps length). */
function cleanOptions(options?: string[]): string[] {
  if (!Array.isArray(options)) return [];
  return options.map((o) => o.trim()).filter(Boolean).slice(0, 30);
}

async function guardAdmin(
  targetOrgId?: string,
): Promise<{ orgId: string; managed: boolean } | { error: string }> {
  try {
    const { orgId, managed } = await requireManagedOrg(targetOrgId);
    return { orgId, managed };
  } catch (err) {
    if (err instanceof AdminRequiredError)    return { error: "Only admins can manage offerings." };
    if (err instanceof ManagedOrgAccessError) return { error: "You don't manage this business." };
    throw err; // unauthenticated redirect / unexpected
  }
}

/** Refresh whichever page the edit came from — the owner's tab or the agency's. */
function revalidateOfferings(orgId: string, managed: boolean): void {
  revalidatePath(managed ? `/agency/client/${orgId}/settings` : "/settings/offerings");
}

export async function createOffering(input: unknown, targetOrgId?: string): Promise<ActionResult> {
  const guard = await guardAdmin(targetOrgId);
  if ("error" in guard) return guard;
  const { orgId, managed } = guard;

  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid offering." };
  const d = parsed.data;

  // New rows go to the end of the catalog (max sortOrder + 1), org-scoped.
  const agg = await db.offering.aggregate({
    where: { orgId },
    _max:  { sortOrder: true },
  });
  const sortOrder = (agg._max.sortOrder ?? -1) + 1;

  const created = await db.offering.create({
    data: {
      orgId, // from session, never the client
      name:        d.name,
      kind:        d.kind,
      description: d.description || null,
      priceText:   d.priceText || null,
      options:     cleanOptions(d.options),
      active:      d.active,
      sortOrder,
    },
    select: { id: true },
  });

  revalidateOfferings(orgId, managed);
  return { ok: true, id: created.id };
}

export async function updateOffering(input: unknown, targetOrgId?: string): Promise<ActionResult> {
  const guard = await guardAdmin(targetOrgId);
  if ("error" in guard) return guard;
  const { orgId, managed } = guard;

  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid offering." };
  const d = parsed.data;

  // updateMany with { id, orgId } guarantees we never edit another org's row:
  // a mismatched orgId simply matches zero rows.
  const res = await db.offering.updateMany({
    where: { id: d.id, orgId },
    data: {
      name:        d.name,
      kind:        d.kind,
      description: d.description || null,
      priceText:   d.priceText || null,
      options:     cleanOptions(d.options),
      active:      d.active,
    },
  });
  if (res.count === 0) return { error: "Offering not found." };

  revalidateOfferings(orgId, managed);
  return { ok: true, id: d.id };
}

export async function deleteOffering(input: unknown, targetOrgId?: string): Promise<ActionResult> {
  const guard = await guardAdmin(targetOrgId);
  if ("error" in guard) return guard;
  const { orgId, managed } = guard;

  const parsed = deleteSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid request." };

  // deleteMany with { id, orgId } guarantees org-scoped deletes only.
  const res = await db.offering.deleteMany({ where: { id: parsed.data.id, orgId } });
  if (res.count === 0) return { error: "Offering not found." };

  revalidateOfferings(orgId, managed);
  return { ok: true, id: parsed.data.id };
}
