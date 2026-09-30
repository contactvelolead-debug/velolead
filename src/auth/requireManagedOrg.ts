/**
 * Resolve WHICH org the caller is allowed to administer.
 *
 * Every settings mutation used to assume "the org I'm logged into", which meant
 * an agency could create client businesses but never configure them — no
 * WhatsApp number, no owner alert number, no business profile. Their leads were
 * captured and then failed at send with `no_contactable_channel`.
 *
 * This is the single authorization chokepoint for acting on ANOTHER org:
 *
 *   • no targetOrgId (or your own id) → you must be ADMIN of your own org
 *     — byte-for-byte the previous behaviour, so solo customers are unaffected
 *   • a different org id            → your org must be type AGENCY *and* the
 *     registered parent of that org, and you must be ADMIN
 *
 * The parent check (`agencyId: session.orgId`) is what preserves tenant
 * isolation: passing another agency's client id matches no row and is rejected,
 * so a caller can never widen their reach by editing the id in a form post.
 *
 * ADMIN is required on BOTH paths — a SALESPERSON at an agency must not be able
 * to reconfigure a client's sending number.
 */
import { requireOrg } from "./requireOrg";
import { AdminRequiredError } from "./requireAdmin";
import { resolveManagedTarget } from "./managedOrgRules";
import { db } from "@/db/prisma";
import { ACTIVE_CLIENT } from "@/core/org/clientLifecycle";

/** Thrown when the caller may not administer the requested org. */
export class ManagedOrgAccessError extends Error {
  constructor(message = "Forbidden: you don't manage this business.") {
    super(message);
    this.name = "ManagedOrgAccessError";
  }
}

export interface ManagedOrg {
  /** The org the caller may act on — ALWAYS use this, never a raw input id. */
  orgId: string;
  /** True when acting on a client business rather than the caller's own org. */
  managed: boolean;
}

export async function requireManagedOrg(targetOrgId?: string | null): Promise<ManagedOrg> {
  const session = await requireOrg(); // redirects to /sign-in when unauthenticated
  const caller  = { orgId: session.orgId, role: session.user.role };

  // Fast path: own org needs no extra lookups at all.
  const isCrossOrg = Boolean(targetOrgId) && targetOrgId !== session.orgId;

  let callerOrgType: string | null = null;
  let matchedChildId: string | null = null;

  if (isCrossOrg) {
    const [callerOrg, clientOrg] = await Promise.all([
      db.organization.findUnique({
        where:  { id: session.orgId },
        select: { type: true },
      }),
      db.organization.findFirst({
        // agencyId is the isolation guarantee — a client of ANY other agency
        // (or a random org id) simply returns null here.
        //
        // ACTIVE_CLIENT: an archived client is one the agency has removed. The
        // page guard (requireAgencyAccess) already refused it, but this is the
        // WRITE chokepoint and it did not, so a hand-built request could still
        // change a removed client's settings or send WhatsApp messages in its
        // name. Every caller of this function is a write the agency should no
        // longer be making once it has given that client's slot back.
        where:  { id: targetOrgId!, agencyId: session.orgId, ...ACTIVE_CLIENT },
        select: { id: true },
      }),
    ]);
    callerOrgType  = callerOrg?.type ?? null;
    matchedChildId = clientOrg?.id ?? null;
  }

  const decision = resolveManagedTarget(caller, targetOrgId, callerOrgType, matchedChildId);

  if (decision.kind === "not_admin") throw new AdminRequiredError();
  if (decision.kind === "forbidden") throw new ManagedOrgAccessError();

  return { orgId: decision.orgId, managed: decision.managed };
}
