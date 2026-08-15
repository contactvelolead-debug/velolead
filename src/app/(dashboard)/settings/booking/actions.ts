"use server";
/**
 * Persists booking settings into Organization.config.booking — the exact shape
 * resolveBookingConfig() reads (src/core/org/bookingConfig.ts).
 *
 * This is where the Air Canada safeguard is anchored: the availability saved here
 * is the ONLY source the AI can ever offer a time from. Nothing else in the
 * pipeline can widen it, so the owner's entry is the outer bound of what the
 * business can be held to.
 *
 * Mirrors saveNudgeConfig, including the optional targetOrgId so an agency can
 * configure a client business it manages (requireManagedOrg re-verifies the
 * agency→client link server-side — the id is never the authorization).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AdminRequiredError } from "@/auth/requireAdmin";
import { requireManagedOrg, ManagedOrgAccessError } from "@/auth/requireManagedOrg";
import { db } from "@/db/prisma";
import { parseHhMm } from "@/core/org/bookingConfig";

const hhmm = z.string().refine((v) => parseHhMm(v) !== null, "Use HH:MM (24-hour)");

const windowSchema = z
  .object({
    day:   z.number().int().min(0).max(6),
    start: hhmm,
    end:   hhmm,
  })
  // Rejected rather than silently repaired: guessing what the owner meant is how
  // an AI ends up promising a time nobody agreed to.
  .refine((w) => (parseHhMm(w.end) ?? 0) > (parseHhMm(w.start) ?? 0), {
    message: "End time must be after start time",
    path:    ["end"],
  });

// Bounds mirror resolveBookingConfig's clamps so the UI can never store a value
// the resolver would silently override.
const schema = z.object({
  enabled:          z.boolean(),
  availability:     z.array(windowSchema).max(40),
  slotMinutes:      z.number().int().min(15).max(120),
  durationMins:     z.number().int().min(10).max(240),
  maxPerSlot:       z.number().int().min(1).max(20),
  maxPerDay:        z.number().int().min(1).max(100),
  minNoticeMinutes: z.number().int().min(0).max(1440),
  horizonDays:      z.number().int().min(1).max(30),
  holdMinutes:      z.number().int().min(5).max(1440),
  offerCount:       z.number().int().min(2).max(4),
});

export async function saveBookingConfig(
  input: unknown,
  targetOrgId?: string,
): Promise<{ ok?: boolean; error?: string }> {
  let orgId: string;
  let managed = false;
  try {
    ({ orgId, managed } = await requireManagedOrg(targetOrgId));
  } catch (err) {
    if (err instanceof AdminRequiredError)    return { error: "Only admins can change booking settings." };
    if (err instanceof ManagedOrgAccessError) return { error: "You don't manage this business." };
    throw err;
  }

  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.errors[0];
    return { error: first?.message ? `Invalid booking settings: ${first.message}` : "Invalid booking settings." };
  }

  const data = parsed.data;
  if (data.enabled && data.availability.length === 0) {
    // Turning booking on with no windows would silently do nothing on every hot
    // lead. Refuse rather than accept a setting that cannot work.
    return { error: "Add at least one available time window before turning booking on." };
  }
  if (data.enabled && !data.availability.some((w) => (parseHhMm(w.end)! - parseHhMm(w.start)!) >= data.durationMins)) {
    // A 30-minute appointment can never fit a 15-minute window, so generateSlots
    // would return nothing and every hot lead would fall through silently.
    return { error: `No window is long enough for a ${data.durationMins}-minute appointment.` };
  }

  const org = await db.organization.findUnique({ where: { id: orgId }, select: { config: true } });
  const existing = (org?.config ?? {}) as Record<string, unknown>;

  await db.organization.update({
    where: { id: orgId },
    data:  { config: { ...existing, booking: data } },
  });

  revalidatePath(managed ? `/agency/client/${orgId}/settings` : "/settings/booking");
  return { ok: true };
}
