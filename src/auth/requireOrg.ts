/**
 * Server-component guard. Returns the session or redirects to /sign-in.
 *
 * Usage in every protected page/layout:
 *   const { orgId, org, user } = await requireOrg();
 *   // then use orgId in every data call
 */
import { redirect } from "next/navigation";
import { getCurrentUser, type OrgSession } from "./currentUser";

export interface GuardedSession {
  orgId: string;
  org: OrgSession["org"];
  user: OrgSession["user"];
}

export async function requireOrg(): Promise<GuardedSession> {
  const session = await getCurrentUser();
  if (!session) redirect("/sign-in");
  return {
    orgId: session.org.id,
    org:   session.org,
    user:  session.user,
  };
}
