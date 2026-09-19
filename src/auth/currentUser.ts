/**
 * Resolves the Clerk session to our own { user, org } pair.
 *
 * On first sign-in: creates an Organization + ADMIN User row (just-in-time).
 * Subsequent calls: single DB lookup — fast.
 *
 * Returns null when there is no active Clerk session (not authenticated).
 */
import { auth, currentUser as clerkCurrentUser } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";
import { trialEndsAtForNewOrg } from "@/core/billing/trialOffer";

// Length of the free self-serve trial granted to every brand-new org on signup.
//
// SEVEN days, and it must stay seven: it is the number said out loud in the
// agency pitch ("saat din aap sirf dekhiye"). A trial that silently runs longer
// than the offer makes the offer a guess, and one that runs shorter makes it a
// broken promise. Trial length is a sales commitment before it is a constant.
//
// Seven also matches how this product proves itself. The owner sees leads
// answered in the first days or never opens the app again; extra weeks only
// delay the decision.
const TRIAL_DAYS = 7;

export interface OrgSession {
  user: {
    id: string;
    clerkUserId: string;
    email: string;
    name: string | null;
    role: string;
    orgId: string;
  };
  org: {
    id: string;
    name: string;
    language: string;
    ingestKey: string;
  };
}

export async function getCurrentUser(): Promise<OrgSession | null> {
  const { userId } = await auth();
  if (!userId) return null;

  // Fast path: user row already exists
  const existing = await db.user.findUnique({
    where:   { clerkUserId: userId },
    include: { org: true },
  });

  if (existing) {
    return {
      user: {
        id:          existing.id,
        clerkUserId: existing.clerkUserId,
        email:       existing.email,
        name:        existing.name,
        role:        existing.role,
        orgId:       existing.orgId,
      },
      org: {
        id:        existing.org.id,
        name:      existing.org.name,
        language:  existing.org.language,
        ingestKey: existing.org.ingestKey,
      },
    };
  }

  // Slow path: first sign-in → provision org + user
  return provisionUser(userId);
}

async function provisionUser(clerkUserId: string): Promise<OrgSession> {
  // Fetch Clerk user profile for name + email
  const clerkUser = await clerkCurrentUser();
  const email = clerkUser?.emailAddresses[0]?.emailAddress ?? "";
  const firstName = clerkUser?.firstName ?? "";
  const lastName  = clerkUser?.lastName  ?? "";
  const fullName  = [firstName, lastName].filter(Boolean).join(" ") || null;
  const orgName   = fullName ? `${fullName}'s Business` : "My Business";

  try {
    const org = await db.$transaction(async (tx) => {
      // Re-check inside the transaction to avoid race conditions
      const race = await tx.user.findUnique({
        where:   { clerkUserId },
        include: { org: true },
      });
      if (race) return race.org; // another request beat us — reuse

      // ── Invited teammate? Join the inviting org instead of creating a new one.
      // Matches a PENDING invitation by the email Clerk verified for this user.
      const invite = email
        ? await tx.invitation.findFirst({
            where:   { email, status: "PENDING" },
            orderBy: { createdAt: "desc" },
          })
        : null;

      if (invite) {
        await tx.user.create({
          data: {
            orgId:       invite.orgId,
            clerkUserId,
            email,
            name:        fullName,
            role:        invite.role, // invited role (ADMIN or SALESPERSON)
          },
        });
        await tx.invitation.update({
          where: { id: invite.id },
          data:  { status: "ACCEPTED", acceptedAt: new Date() },
        });
        const joined = await tx.organization.findUnique({ where: { id: invite.orgId } });
        if (joined) {
          logger.info({ clerkUserId, orgId: invite.orgId }, "User joined org via invitation");
          return joined;
        }
        // Inviting org vanished (rare) — fall through to fresh-org creation.
      }

      const newOrg = await tx.organization.create({
        data: {
          name:        orgName,
          language:    "HINGLISH",
          // Every new org starts AGENCY-capable, and that is deliberate.
          //
          // Agencies are the market. Their trial has to include the agency
          // layer or it demonstrates nothing — and type is one of the two gates
          // on it (the other is the clientOrgs entitlement, which the trial now
          // grants). Waiting for a payment to flip this meant an agency could
          // never try the only thing it came for.
          //
          // It is safe for a solo business too: with no client rows,
          // resolveBillingState() returns exactly what a STANDARD org returns,
          // and cross-org access is gated by the agencyId PARENT LINK, never by
          // this field alone. A solo owner simply never opens the tab.
          //
          // What actually limits anyone is the entitlement. Trial over and
          // unpaid, clientOrgs falls to 0: no new clients, existing ones still
          // visible, nothing to revoke by hand.
          type:        "AGENCY",
          // Self-serve 7-day trial — for the first TRIAL_SLOTS signups only
          // (see trialOffer.ts). While unexpired the org has the whole product
          // with a small lead allowance, no payment needed. Once the places are
          // gone this is null, and the dashboard sends the org to /billing.
          trialEndsAt: await trialEndsAtForNewOrg(tx, TRIAL_DAYS),
          users: {
            create: {
              clerkUserId,
              email,
              name: fullName,
              role: "ADMIN",
            },
          },
        },
        include: { users: true },
      });
      return newOrg;
    });

    logger.info({ clerkUserId, orgId: org.id }, "Provisioned new org + user");

    // Fetch again to get the canonical user row
    const user = await db.user.findUnique({
      where:   { clerkUserId },
      include: { org: true },
    });

    if (!user) throw new Error("User not found after provisioning");

    return {
      user: {
        id:          user.id,
        clerkUserId: user.clerkUserId,
        email:       user.email,
        name:        user.name,
        role:        user.role,
        orgId:       user.orgId,
      },
      org: {
        id:        user.org.id,
        name:      user.org.name,
        language:  user.org.language,
        ingestKey: user.org.ingestKey,
      },
    };
  } catch (err) {
    // Unique constraint on clerkUserId: another concurrent request provisioned first
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const user = await db.user.findUnique({
        where:   { clerkUserId },
        include: { org: true },
      });
      if (user) {
        return {
          user: {
            id:          user.id,
            clerkUserId: user.clerkUserId,
            email:       user.email,
            name:        user.name,
            role:        user.role,
            orgId:       user.orgId,
          },
          org: {
            id:        user.org.id,
            name:      user.org.name,
            language:  user.org.language,
            ingestKey: user.org.ingestKey,
          },
        };
      }
    }
    throw err;
  }
}
