"use server";
/**
 * Team invitations. Creating an invite is seat-limit enforced against the org's
 * plan entitlements. The actual "join" happens in provisionUser() when the invited
 * email signs up. Email delivery is best-effort — the invite row is the source of truth.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Resend } from "resend";
import { getCurrentUser } from "@/auth/currentUser";
import { db } from "@/db/prisma";
import { getSeatUsage } from "@/core/billing/usage";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

const emailSchema = z.string().email();

async function sendInviteEmail(to: string, orgName: string): Promise<void> {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) return; // not configured — skip silently
  try {
    const resend = new Resend(env.RESEND_API_KEY);
    await resend.emails.send({
      from:    env.RESEND_FROM_EMAIL,
      to,
      subject: `You're invited to join ${orgName} on Velolead`,
      text:
        `You've been invited to join ${orgName} on Velolead.\n\n` +
        `Sign up using THIS email address (${to}) to join the team automatically:\n` +
        `${env.NEXT_PUBLIC_APP_URL}/sign-up\n\n` +
        `If you didn't expect this, you can ignore this email.`,
    });
  } catch (err) {
    logger.warn({ to, err: String(err) }, "invite email failed to send (invite still created)");
  }
}

export async function createInvite(email: string): Promise<{ ok?: boolean; error?: string }> {
  const session = await getCurrentUser();
  if (!session) return { error: "Not signed in." };
  if (session.user.role !== "ADMIN") return { error: "Only admins can invite team members." };

  const parsed = emailSchema.safeParse(email.trim().toLowerCase());
  if (!parsed.success) return { error: "Enter a valid email address." };
  const cleanEmail = parsed.data;
  const orgId = session.org.id;

  // Already a member of this org?
  const existingUser = await db.user.findFirst({
    where:  { orgId, email: cleanEmail },
    select: { id: true },
  });
  if (existingUser) return { error: "That person is already on your team." };

  // Seat limit (members + pending invites) — enforced here.
  const seats = await getSeatUsage(orgId);
  if (seats.full) {
    return { error: `Seat limit reached (${seats.cap}). Upgrade your plan to add more members.` };
  }

  try {
    await db.invitation.create({
      data: { orgId, email: cleanEmail, role: "SALESPERSON", status: "PENDING" },
    });
  } catch (err) {
    // @@unique([orgId, email]) — a pending/old invite already exists
    return { error: "An invite for that email already exists." };
  }

  await sendInviteEmail(cleanEmail, session.org.name);
  revalidatePath("/salespeople");
  return { ok: true };
}

export async function revokeInvite(invitationId: string): Promise<{ ok?: boolean; error?: string }> {
  const session = await getCurrentUser();
  if (!session) return { error: "Not signed in." };
  if (session.user.role !== "ADMIN") return { error: "Only admins can manage invites." };

  // Scoped to caller's org — can't touch another org's invites.
  await db.invitation.updateMany({
    where: { id: invitationId, orgId: session.org.id, status: "PENDING" },
    data:  { status: "REVOKED" },
  });
  revalidatePath("/salespeople");
  return { ok: true };
}
