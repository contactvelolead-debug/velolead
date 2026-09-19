/**
 * Plan-usage metering. Resolves an org's current consumption against the limits
 * from its subscription plan ([@/billing/plans] entitlements).
 *
 * Used by:
 *   • handleNewLead — soft-enforce the monthly lead cap (pause auto-response, never drop)
 *   • /billing      — show "X / cap" usage
 *   • invite actions + /salespeople — enforce + display seat limits
 */
import { db } from "@/db/prisma";
import { getEntitlements, isOutreachBlocked } from "@/billing/plans";
import { resolveBillingState } from "@/core/billing/billingScope";
import { TRIAL_LEAD_CAP } from "@/core/billing/trialOffer";
import type { SubscriptionStatus } from "@prisma/client";

// Entitlements a trial org inherits while its trial is active and it has no paid
// plan: Starter limits. Keeps trial leads bounded but auto-responded.
// What a free trial is worth. This is an AGENCY tier on purpose.
//
// The product is sold to agencies, and the whole offer is "give me one client
// business and watch it for seven days". On Starter entitlements that trial
// cannot show the thing being sold: clientOrgs is 0, so the Agency tab is an
// upgrade card and no client business can be added at all. The trial has to
// contain the feature the trial exists to demonstrate.
//
// It also expires cleanly. When the trial ends the org falls back to its real
// plan — usually none — so entitlements drop to zero, adding clients stops, and
// existing client data stays visible. Nothing has to be taken away by hand.
const TRIAL_PLAN_KEY = "agency5_monthly";

/**
 * The billing facts every meter needs. Structural on purpose so a caller can
 * pass a BillingState without this module importing its type.
 */
interface TrialResolvable {
  status:  SubscriptionStatus | null;
  planKey: string | null;
  allowed: boolean;
}

/** No active paid plan, but still inside the free trial window. */
function isOnTrial(billing: TrialResolvable): boolean {
  return isOutreachBlocked(billing.status) && billing.allowed;
}

/**
 * Entitlements for an org, with the TRIAL substitution applied.
 *
 * EVERY meter must resolve limits through here, never through
 * getEntitlements(billing.planKey) directly. A trial org has no Subscription
 * row, so its planKey is null and getEntitlements falls through to
 * DEFAULT_ENTITLEMENTS — seats 1, clientOrgs 0. That is how the trial lost the
 * exact feature it exists to demonstrate: the lead meter applied the
 * substitution and the client-slot meter did not, so an agency on trial got a
 * 2,500-lead allowance and could not add a single client business. The Agency
 * tab showed an upgrade card for the whole seven days.
 *
 * One resolver, used by all three meters, is what stops that drifting apart
 * again.
 */
function entitlementsFor(billing: TrialResolvable) {
  if (!isOnTrial(billing)) return getEntitlements(billing.planKey);
  // The trial shows the whole Agency 5 product — client slots, seats, the agency
  // view — but answers only TRIAL_LEAD_CAP leads. Each answered lead costs a Claude
  // call, and at Agency 5's 2,500 one unpaid trial could run to ~₹5,000.
  return { ...getEntitlements(TRIAL_PLAN_KEY), leadCapPerMonth: TRIAL_LEAD_CAP };
}

// India has no DST, so a fixed offset is exact — the same constant the nudge,
// booking and digest layers use.
const IST_OFFSET_MS = 5.5 * 3_600_000;

/**
 * First instant of the current billing month, aligned to IST — NOT UTC.
 *
 * Every customer is an Indian business reading "leads this month" against an
 * Indian calendar. A UTC boundary rolls the month over at 05:30 IST, so leads
 * created between midnight and 05:30 on the 1st were counted against the
 * PREVIOUS month — keeping an org that had just hit its cap blocked for five
 * and a half hours into a month it had already paid for.
 */
export function startOfBillingMonth(d = new Date()): Date {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  // Midnight IST on the 1st of that IST month, expressed as a real UTC instant.
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST_OFFSET_MS);
}

// ── Lead usage ──────────────────────────────────────────────────────────────

export interface LeadUsage {
  used:           number;
  cap:            number | null; // fair-use ceiling; every plan is finite (null only for no-plan default)
  overLimit:      boolean;
  status:         SubscriptionStatus | null;
  billingBlocked: boolean; // no active subscription → paid outreach must pause
}

export async function getLeadUsage(orgId: string): Promise<LeadUsage> {
  // Billing resolves UP to the paying org (an agency pays for its clients) and
  // usage pools ACROSS it. For a STANDARD org both collapse to this org alone,
  // so a solo customer behaves exactly as before.
  const billing = await resolveBillingState(orgId);

  // An org with no ACTIVE paid plan but an unexpired trial is "on trial": it gets
  // Starter entitlements and is NOT billing-blocked, so trial leads still get the
  // auto-response — just bounded. `allowed` is true here only via the trial branch
  // (status is not ACTIVE), so blocked && allowed ⇒ the trial is live.
  const blocked = isOutreachBlocked(billing.status);
  const onTrial = isOnTrial(billing);

  const { leadCapPerMonth } = entitlementsFor(billing);

  // Pooled count: one shared allowance across the agency and every client it
  // manages, so a lead is capped by what the AGENCY bought — not by a client
  // org that was never sold a plan.
  const used = await db.lead.count({
    where: { orgId: { in: billing.scopeOrgIds }, createdAt: { gte: startOfBillingMonth() } },
  });

  return {
    used,
    cap:            leadCapPerMonth,
    overLimit:      leadCapPerMonth !== null && used > leadCapPerMonth,
    status:         billing.status,
    billingBlocked: blocked && !onTrial,
  };
}

// ── Seat usage ──────────────────────────────────────────────────────────────
// A seat is consumed by an existing member OR a pending invitation.

export interface SeatUsage {
  used:    number;
  cap:     number;
  full:    boolean;
  members: number;
  pending: number;
}

export async function getSeatUsage(orgId: string): Promise<SeatUsage> {
  // Same resolution as leads: the allowance comes from the PAYING org's plan and
  // is shared across the agency and its clients. An agency's staff therefore sit
  // against the agency's plan — never against a client org that has no plan of
  // its own — and a client org can hold users without needing its own seats.
  // A STANDARD org's scope is just itself, so nothing changes for solo customers.
  const billing = await resolveBillingState(orgId);
  const { seats } = entitlementsFor(billing);

  const [members, pending] = await Promise.all([
    db.user.count({ where: { orgId: { in: billing.scopeOrgIds } } }),
    db.invitation.count({ where: { orgId: { in: billing.scopeOrgIds }, status: "PENDING" } }),
  ]);

  const used = members + pending;
  return { used, cap: seats, full: used >= seats, members, pending };
}

// ── Client-business usage (the agency pricing unit) ─────────────────────────

export interface ClientUsage {
  used:    number;
  cap:     number;
  full:    boolean;
  /** False when this org's plan has no agency entitlement at all. */
  enabled: boolean;
}

/**
 * How many client businesses this org manages, against its plan's allowance.
 *
 * Client slots — not seats — are what an agency buys, so this is the check that
 * gates adding a client. `enabled: false` means the org simply isn't on an
 * agency plan; the UI shows an upgrade prompt rather than an error.
 */
export async function getClientUsage(orgId: string): Promise<ClientUsage> {
  const billing = await resolveBillingState(orgId);
  const { clientOrgs } = entitlementsFor(billing);

  // scopeOrgIds is [billingOrg, ...its clients] — the clients are everything else.
  const used = Math.max(billing.scopeOrgIds.length - 1, 0);

  return {
    used,
    cap:     clientOrgs,
    full:    used >= clientOrgs,
    enabled: clientOrgs > 0,
  };
}
