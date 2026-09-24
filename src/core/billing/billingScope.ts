/**
 * Who pays for this org, and whose usage counts against that plan.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 * An AGENCY buys one subscription and manages several CLIENT orgs. Client orgs
 * are created by the agency (POST /api/agency/clients) and have no subscription
 * and no trial of their own — so every billing check that looked only at the
 * lead's own orgId concluded "no active subscription" and paused outreach. The
 * result: an agency could onboard clients and not one of their leads would ever
 * be messaged.
 *
 * This module makes billing resolve UP to the paying org, and usage resolve
 * ACROSS the whole agency. It is deliberately the single source of truth for
 * both, so the pipeline, the dashboard gate and the seat check can never
 * disagree about whether an org may spend.
 *
 * ── Both business models, one code path ──────────────────────────────────────
 * A solo customer is a STANDARD org: it bills for itself and its scope is just
 * itself, so every resolution below collapses to exactly the previous
 * behaviour — same queries, same numbers. Nothing about the single-customer
 * product changes. Agency support is purely additive.
 *
 *   STANDARD  → pays for itself;      scope = [itself]
 *   AGENCY    → pays for itself;      scope = [itself, ...its clients]
 *   CLIENT    → pays via its agency;  scope = [agency,  ...all its siblings]
 *
 * A CLIENT whose agencyId is somehow null falls back to STANDARD behaviour
 * rather than silently becoming unbillable.
 */
import type { PrismaClient, SubscriptionStatus } from "@prisma/client";
import { db } from "@/db/prisma";
import { ACTIVE_CLIENT } from "@/core/org/clientLifecycle";
import { hasAccess } from "@/billing/plans";

export interface BillingScope {
  /** The org whose subscription + trial govern access and plan limits. */
  billingOrgId: string;
  /** Every org whose usage counts against the shared plan (includes billingOrgId). */
  scopeOrgIds: string[];
  /** True when this org's billing comes from a parent agency. */
  inherited: boolean;
}

export interface BillingState extends BillingScope {
  status:      SubscriptionStatus | null;
  planKey:     string | null;
  trialEndsAt: Date | null;
  /** ACTIVE paid plan OR a live trial on the BILLING org. */
  allowed:     boolean;
}

type ScopeClient = Pick<PrismaClient, "organization">;
type StateClient = Pick<PrismaClient, "organization" | "subscription">;

/**
 * Resolve the paying org and the usage pool for `orgId`.
 *
 * Costs one query for a STANDARD org (the same lookup the old code already did)
 * and two for an agency/client — never per-lead N+1.
 */
export async function resolveBillingScope(
  orgId: string,
  client: ScopeClient = db,
): Promise<BillingScope> {
  const org = await client.organization.findUnique({
    where:  { id: orgId },
    select: { id: true, type: true, agencyId: true },
  });

  // Missing org (deleted mid-flight) — treat as self-billing so callers still
  // get a well-formed scope and the usual "no subscription" gate applies.
  if (!org) return { billingOrgId: orgId, scopeOrgIds: [orgId], inherited: false };

  const isAgency = org.type === "AGENCY";
  const isClient = org.type === "CLIENT" && Boolean(org.agencyId);

  // STANDARD orgs (and orphaned clients) bill for themselves — unchanged path.
  if (!isAgency && !isClient) {
    return { billingOrgId: orgId, scopeOrgIds: [orgId], inherited: false };
  }

  const billingOrgId = isAgency ? org.id : org.agencyId!;

  // Archived clients are out of scope on purpose: they no longer occupy a paid
  // slot, and their old leads must stop counting against the pooled monthly
  // allowance the agency is still paying for.
  const clients = await client.organization.findMany({
    where:  { agencyId: billingOrgId, ...ACTIVE_CLIENT },
    select: { id: true },
  });

  // Dedupe defensively: an agency should never list itself as its own client,
  // but a bad row must not double-count that org's leads against the cap.
  const scopeOrgIds = Array.from(new Set([billingOrgId, ...clients.map((c) => c.id)]));

  return { billingOrgId, scopeOrgIds, inherited: billingOrgId !== orgId };
}

/**
 * Full billing picture for `orgId`: who pays, what plan, and whether the org
 * may currently use the product at all.
 *
 * `allowed` mirrors hasAccess() — an ACTIVE paid plan OR a live trial — but
 * evaluated against the BILLING org, so an agency's clients inherit both its
 * paid plan and its trial.
 */
export async function resolveBillingState(
  orgId: string,
  client: StateClient = db,
): Promise<BillingState> {
  const scope = await resolveBillingScope(orgId, client);

  const [sub, billingOrg] = await Promise.all([
    client.subscription.findUnique({
      where:  { orgId: scope.billingOrgId },
      select: { planKey: true, status: true },
    }),
    client.organization.findUnique({
      where:  { id: scope.billingOrgId },
      select: { trialEndsAt: true },
    }),
  ]);

  const status      = sub?.status  ?? null;
  const planKey     = sub?.planKey ?? null;
  const trialEndsAt = billingOrg?.trialEndsAt ?? null;

  return {
    ...scope,
    status,
    planKey,
    trialEndsAt,
    allowed: hasAccess(status, trialEndsAt),
  };
}
