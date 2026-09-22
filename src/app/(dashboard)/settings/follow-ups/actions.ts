"use server";
/**
 * Persists follow-up config into Organization.config.followUp — the exact shape
 * resolveFollowUpConfig() + scheduleFollowUps() already read. No new logic;
 * mirrors how /api/settings/routing persists routing config.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin, AdminRequiredError } from "@/auth/requireAdmin";
import { db } from "@/db/prisma";

const stepSchema = z.object({
  delayMinutes: z.number().min(0).max(100_000),
  message:      z.string().trim().max(1000).optional(),
});

const schema = z.object({
  enabled:  z.boolean(),
  maxSteps: z.number().int().min(0).max(10),
  steps:    z.array(stepSchema).max(10),
});

export async function saveFollowUpConfig(
  input: unknown,
): Promise<{ ok?: boolean; error?: string }> {
  let orgId: string;
  try {
    ({ orgId } = await requireAdmin()); // ADMIN-only: follow-up sequence config
  } catch (err) {
    if (err instanceof AdminRequiredError) return { error: "Only admins can change follow-up settings." };
    throw err; // unauthenticated redirect / unexpected
  }

  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: "Those follow-up settings don't look right. Check the timings and message, then save again." };

  // Drop empty messages so the per-step Hinglish default kicks in (existing behaviour)
  const cleaned = {
    ...parsed.data,
    steps: parsed.data.steps.map((s) => ({
      delayMinutes: s.delayMinutes,
      ...(s.message ? { message: s.message } : {}),
    })),
  };

  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { config: true },
  });
  const existing = (org?.config ?? {}) as Record<string, unknown>;

  await db.organization.update({
    where: { id: orgId },
    data:  { config: { ...existing, followUp: cleaned } },
  });

  revalidatePath("/settings/follow-ups");
  return { ok: true };
}
