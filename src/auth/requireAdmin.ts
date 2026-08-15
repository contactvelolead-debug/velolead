/**
 * Admin-only guard. Builds on requireOrg (which redirects unauthenticated callers
 * to /sign-in), then rejects any authenticated user whose role is not ADMIN.
 *
 * Use this for org-wide settings mutations that a SALESPERSON must not perform —
 * e.g. rotating the ingest key (instantly breaks every inbound integration),
 * changing org name/language, channel/follow-up/routing config.
 *
 * The org CREATOR is provisioned as ADMIN (see provisionUser in currentUser.ts),
 * so a legitimate single-admin org is never locked out.
 *
 *   • Unauthenticated  → redirect to /sign-in (inherited from requireOrg).
 *   • Authenticated, not ADMIN → throws AdminRequiredError.
 *   • ADMIN → returns the GuardedSession (orgId/org/user).
 *
 * For Server Actions that return void or data, just `await requireAdmin()` and let
 * the throw reject the action. For actions/route handlers that surface a structured
 * error, catch AdminRequiredError and map it to a 403 / { error } — see call sites.
 */
import { requireOrg, type GuardedSession } from "./requireOrg";

/** Thrown when an authenticated non-admin attempts an admin-only action. */
export class AdminRequiredError extends Error {
  constructor(message = "Forbidden: this action requires an admin.") {
    super(message);
    this.name = "AdminRequiredError";
  }
}

export async function requireAdmin(): Promise<GuardedSession> {
  const session = await requireOrg(); // redirects to /sign-in if unauthenticated
  if (session.user.role !== "ADMIN") {
    throw new AdminRequiredError();
  }
  return session;
}
