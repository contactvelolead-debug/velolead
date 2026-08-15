/**
 * The pure authorization rule behind requireManagedOrg — no DB, no redirects.
 *
 * Split out so the decision itself is unit-testable. requireManagedOrg does the
 * two lookups and hands the results here; this decides. Keeping the rule
 * separate from the I/O is what makes "can an agency edit another agency's
 * client?" a test rather than a code review.
 */

export type OrgRole = "ADMIN" | "SALESPERSON" | string;

export type ManagedTarget =
  | { kind: "ok"; orgId: string; managed: boolean }
  /** Authenticated, correct tenant, but not an ADMIN. */
  | { kind: "not_admin" }
  /** Caller may not touch this org at all. */
  | { kind: "forbidden" };

/**
 * @param session        the caller's org id + role
 * @param targetOrgId    org id requested by the caller (untrusted input)
 * @param callerOrgType  Organization.type of the CALLER's org
 * @param matchedChildId id of the org found by `{ id: targetOrgId, agencyId: session.orgId }`,
 *                       or null when no such row exists — this is the parent-link proof
 */
export function resolveManagedTarget(
  session: { orgId: string; role: OrgRole },
  targetOrgId: string | null | undefined,
  callerOrgType: string | null,
  matchedChildId: string | null,
): ManagedTarget {
  // ── Own org — the solo-customer path, byte-for-byte the old behaviour ─────
  if (!targetOrgId || targetOrgId === session.orgId) {
    if (session.role !== "ADMIN") return { kind: "not_admin" };
    return { kind: "ok", orgId: session.orgId, managed: false };
  }

  // ── Cross-org — only an agency, only its OWN clients ─────────────────────
  // Tenant checks run before the role check so "you don't manage this business"
  // is never leaked as "you're not an admin" for an org the caller can't see.
  if (callerOrgType !== "AGENCY") return { kind: "forbidden" };
  if (!matchedChildId)            return { kind: "forbidden" };
  if (session.role !== "ADMIN")   return { kind: "not_admin" };

  // Return the id from the matched ROW, never the caller's raw input.
  return { kind: "ok", orgId: matchedChildId, managed: true };
}
