"use server";
/**
 * Persists owner-nudge config into Organization.config.nudge — the exact shape
 * resolveNudgeConfig() already reads (src/core/org/nudgeConfig.ts).
 *
 * This closes a real gap: the nudge cadence and quiet hours were enforced by the
 * pipeline but had NO user interface, so they could only be changed by hand-
 * editing JSON in the database. Backend behaviour a customer cannot see or
 * control is effectively not shipped.
 *
 * Mirrors saveFollowUpConfig, but takes an optional targetOrgId so an agency can
 * tune these for a client business it manages (requireManagedOrg re-verifies the
 * agency→client link server-side — the id is never the authorization).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AdminRequiredError } from "@/auth/requireAdmin";
import { requireManagedOrg, ManagedOrgAccessError } from "@/auth/requireManagedOrg";
import { db } from "@/db/prisma";

const schema = z.object({
  enabled:         z.boolean(),
  // Bounds mirror resolveNudgeConfig's clamps so the UI can never store a value
  // the resolver would silently override. 5-minute floor stops a misconfigured
  // org hammering its own WhatsApp number into a spam-report ban.
  intervalMinutes: z.number().int().min(5).max(1440),
  maxAttempts:     z.number().int().min(1).max(50),
  quietStart:      z.number().int().min(0).max(23),
  quietEnd:        z.number().int().min(0).max(23),
  // 0 = never hand back; otherwise 5 min … 24 h (mirrors clampHandBack).
  handBackMinutes: z.number().int().min(0).max(1440)
    .refine((n) => n === 0 || n >= 5, "0 or at least 5 minutes"),
});

export async function saveNudgeConfig(
  input: unknown,
  targetOrgId?: string,
): Promise<{ ok?: boolean; error?: string }> {
  let orgId: string;
  let managed = false;
  try {
    ({ orgId, managed } = await requireManagedOrg(targetOrgId));
  } catch (err) {
    if (err instanceof AdminRequiredError)    return { error: "Only admins can change reminder settings." };
    if (err instanceof ManagedOrgAccessError) return { error: "You don't manage this business." };
    throw err;
  }

  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: "Those reminder settings don't look right. Check the timings, then save again." };

  const { enabled, intervalMinutes, maxAttempts, quietStart, quietEnd, handBackMinutes } = parsed.data;

  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { config: true },
  });
  const existing = (org?.config ?? {}) as Record<string, unknown>;

  await db.organization.update({
    where: { id: orgId },
    data: {
      config: {
        ...existing,
        nudge: {
          enabled,
          intervalMinutes,
          maxAttempts,
          // start === end disables quiet hours entirely (see isQuietHour).
          quietHours: { start: quietStart, end: quietEnd },
          handBackMinutes,
        },
      },
    },
  });

  revalidatePath(managed ? `/agency/client/${orgId}/settings` : "/settings/nudges");
  return { ok: true };
}

// NOTE: no non-async exports here. A "use server" module may only export async
// functions — a constant would be silently swapped for a server-reference proxy
// on the client and blow up at render. The page reads DEFAULT_NUDGE straight
// from @/core/org/nudgeConfig instead.
