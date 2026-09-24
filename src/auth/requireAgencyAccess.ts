/**
 * Server-component guard for agency → client access.
 *
 * Verifies two things before returning:
 *   1. The logged-in user's org has type === AGENCY.
 *   2. The `clientOrgId` from the URL has agencyId === logged-in user's orgId.
 *
 * The second check is what preserves tenant isolation: Client A's data can only
 * be viewed if the requesting user's org is provably Client A's parent agency.
 * A user whose org is not an agency, or whose agency is not the correct parent,
 * is redirected — never shown a 403 that leaks existence information.
 */
import { redirect } from "next/navigation";
import { getCurrentUser } from "./currentUser";
import { db } from "@/db/prisma";
import { ACTIVE_CLIENT } from "@/core/org/clientLifecycle";

export interface AgencySession {
  agencyOrgId: string;
  clientOrgId: string;
  clientOrg: { id: string; name: string; language: string; ingestKey: string };
}

export async function requireAgencyAccess(
  clientOrgId: string,
): Promise<AgencySession> {
  const session = await getCurrentUser();
  if (!session) redirect("/sign-in");

  const agencyOrgId = session.org.id;

  // One round-trip: verify agency type AND that clientOrg is our child
  const [agencyOrg, clientOrg] = await Promise.all([
    db.organization.findUnique({
      where:  { id: agencyOrgId },
      select: { type: true },
    }),
    db.organization.findFirst({
      // agencyId = agencyOrgId is the isolation guarantee —
      // this query will return null for any org that isn't our client
      // ACTIVE_CLIENT keeps an archived client unreachable by URL too. Without
      // it the agency could still open, configure and test a business it has
      // already removed, and whose slot has been given back.
      where:  { id: clientOrgId, agencyId: agencyOrgId, ...ACTIVE_CLIENT },
      select: { id: true, name: true, language: true, ingestKey: true },
    }),
  ]);

  if (agencyOrg?.type !== "AGENCY") {
    // Not an agency account — send them to their own leads page
    redirect("/leads");
  }

  if (!clientOrg) {
    // clientOrgId is either invalid or belongs to a different agency
    redirect("/agency");
  }

  return { agencyOrgId, clientOrgId: clientOrg.id, clientOrg };
}
