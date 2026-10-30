/**
 * Who receives an org's owner EMAIL — the hot-lead alert fallback, the daily
 * agenda and the warm digest.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 * All three used to resolve the address the same way, inline: assigned rep →
 * the org's ADMIN → env default. A CLIENT org has no users at all (an agency
 * creates it with a name and nothing else), and in production the env default is
 * deliberately blank (ownerEnvFallback.ts). So for every client business the
 * chain fell all the way through: a HOT lead whose WhatsApp alert could not be
 * delivered reached NOBODY — only a FAILED event on the lead — and the agency
 * that set the client up and answers for it never heard either.
 *
 * The standard answer is to escalate to the account that manages the business:
 * when a client has no one of its own to tell, tell its agency's admin. One
 * resolver, used by all three callers, so the rule cannot drift between them.
 *
 * ── Tenant safety ────────────────────────────────────────────────────────────
 * The agency is read from the client's OWN row (Organization.agencyId), never
 * from anything a request supplied, and the admin must belong to an org that is
 * really an AGENCY. An ARCHIVED client has left its agency, so it never escalates.
 *
 * The decision itself is the pure pickOwnerEmailRecipient, so it is unit-tested
 * without a database; resolveOwnerEmailRecipient only gathers its inputs.
 */
import { db } from "@/db/prisma";
import { ownerAlertEmailEnvDefault } from "@/core/org/ownerEnvFallback";

export interface OwnerEmailRecipient {
  email: string;
  name:  string | null;
  /** Path (no host) of the leads list THIS recipient can open after signing in. */
  leadsPath: string;
  /** "[Client name] " when an agency is being told about a client's lead, else "". */
  subjectPrefix: string;
  /** True when the address belongs to the managing agency, not the org itself. */
  viaAgency: boolean;
}

interface Person {
  email: string | null;
  name:  string | null;
}

export interface OwnerEmailInputs {
  orgId:       string;
  rep?:        Person | null;
  orgAdmin:    Person | null;
  /** Set only when the org is a CLIENT with an agency. */
  client:      { name: string; archived: boolean } | null;
  agencyAdmin: Person | null;
  envDefault:  string;
}

/** Pure decision: rep → org admin → (client only) agency admin → env default → null. */
export function pickOwnerEmailRecipient(i: OwnerEmailInputs): OwnerEmailRecipient | null {
  const own = (email: string, name: string | null): OwnerEmailRecipient => ({
    email, name, leadsPath: "/leads", subjectPrefix: "", viaAgency: false,
  });

  if (i.rep?.email)      return own(i.rep.email, i.rep.name);
  if (i.orgAdmin?.email) return own(i.orgAdmin.email, i.orgAdmin.name);

  if (i.client && !i.client.archived && i.agencyAdmin?.email) {
    return {
      email:         i.agencyAdmin.email,
      name:          i.agencyAdmin.name,
      // The agency views a client's leads under its own login, at this path —
      // /leads would open the AGENCY's own (empty) lead list instead.
      leadsPath:     `/agency/client/${i.orgId}/leads`,
      subjectPrefix: `[${i.client.name}] `,
      viaAgency:     true,
    };
  }

  if (i.envDefault) return own(i.envDefault, null);
  return null;
}

/** Gather the inputs from the database and decide. Never reads another agency. */
export async function resolveOwnerEmailRecipient(
  orgId: string,
  rep?:  Person | null,
): Promise<OwnerEmailRecipient | null> {
  const envDefault = ownerAlertEmailEnvDefault();
  if (rep?.email) {
    return pickOwnerEmailRecipient({ orgId, rep, orgAdmin: null, client: null, agencyAdmin: null, envDefault });
  }

  // Oldest admin first: the person who created the account, deterministically.
  const orgAdmin = await db.user.findFirst({
    where:   { orgId, role: "ADMIN" },
    orderBy: { createdAt: "asc" },
    select:  { email: true, name: true },
  });

  let client: OwnerEmailInputs["client"] = null;
  let agencyAdmin: Person | null = null;

  if (!orgAdmin?.email) {
    const org = await db.organization.findUnique({
      where:  { id: orgId },
      select: { name: true, type: true, agencyId: true, archivedAt: true },
    });
    if (org?.type === "CLIENT" && org.agencyId) {
      client = { name: org.name, archived: org.archivedAt !== null };
      if (!client.archived) {
        agencyAdmin = await db.user.findFirst({
          where:   { orgId: org.agencyId, role: "ADMIN", org: { type: "AGENCY" } },
          orderBy: { createdAt: "asc" },
          select:  { email: true, name: true },
        });
      }
    }
  }

  return pickOwnerEmailRecipient({ orgId, rep: null, orgAdmin, client, agencyAdmin, envDefault });
}
