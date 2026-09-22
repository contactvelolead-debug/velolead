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
import { QUOTA_LOCK_NAMESPACE, orgQuotaLockKey } from "@/queue/withCronLock";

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

  // Seat limit (members + pending invites). Counted then inserted, which two
  // requests can interleave — a double-click on "Send invite" put an org one seat
  // over its plan. Serialised per org, so the count that decides is the one
  // nothing else can change under it. Same advisory-lock pattern as booking.
  const refusal = await db.$transaction(async (tx) => {
    // $executeRaw, NOT $queryRaw: pg_advisory_xact_lock returns void, and Prisma
    // cannot deserialise a void column — it throws "Failed to deserialize column of
    // type 'void'", which turned every call here into a 500.
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(${QUOTA_LOCK_NAMESPACE}::int, ${orgQuotaLockKey(orgId)}::int)
    `;

    const seats = await getSeatUsage(orgId);
    if (seats.full) {
      return `Seat limit reached (${seats.cap}). Upgrade your plan to add more members.`;
    }

    try {
      await tx.invitation.create({
        data: { orgId, email: cleanEmail, role: "SALESPERSON", status: "PENDING" },
      });
    } catch {
      // @@unique([orgId, email]) — a pending/old invite already exists
      return "An invite for that email already exists.";
    }
    return null;
    // The seat count runs on a second pooled connection inside this transaction,
    // which can take longer than Prisma's 5s default once the database is a region
    // away — and a timeout here reads to the admin as "invite failed".
  }, { timeout: 15_000, maxWait: 10_000 });
  if (refusal) return { error: refusal };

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
