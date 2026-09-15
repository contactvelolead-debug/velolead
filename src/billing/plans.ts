import { env } from "@/lib/env";
import type { SubscriptionStatus } from "@prisma/client";
import { TIERS, planIdEnvKey, type BillingCycle } from "@/billing/planTiers";

// ── Plan catalog ─────────────────────────────────────────────────────────────
// GENERATED from the tier table in planTiers.ts. To change pricing, edit that
// table — never this file. To add a tier: add a row there, create the plan in
// dashboard.razorpay.com, and add its RAZORPAY_PLAN_<SLUG>_<CYCLE> env var.

export type PlanKey = string;
export type { BillingCycle } from "@/billing/planTiers";

/** Enforced limits for a plan. Resolved per-org via getEntitlements(). */
export interface PlanEntitlements {
  /** Max leads auto-responded to per calendar month (fair-use ceiling). Every
   *  plan sets a finite number — no plan is uncapped. On an agency plan this is
   *  POOLED across the agency and all its clients. */
  leadCapPerMonth: number | null;
  /** Max users (members + pending invites). Pooled across an agency's orgs. */
  seats: number;
  /**
   * Max CLIENT businesses this plan may manage. 0 = agency mode not included.
   * This is the AGENCY PRICING UNIT — see the note in planTiers.ts.
   */
  clientOrgs: number;
}

export interface PlanDef {
  key: PlanKey;
  name: string;
  cycle: BillingCycle;
  /** Price in paise (₹ × 100). Displayed as ₹ amount / month or year. */
  amountPaise: number;
  features: string[];
  entitlements: PlanEntitlements;
  razorpayPlanId: () => string;
}

// Read the Razorpay plan id lazily AND by name, so adding a tier needs nothing
// here — only its env var. A missing id resolves to "", which the billing UI
// already treats as "contact sales", so an unconfigured tier degrades quietly
// instead of throwing at import time.
function razorpayPlanIdFor(slug: string, cycle: BillingCycle): () => string {
  return () =>
    (env as unknown as Record<string, string | undefined>)[planIdEnvKey(slug, cycle)] ?? "";
}

function buildCatalog(): Record<PlanKey, PlanDef> {
  const out: Record<PlanKey, PlanDef> = {};
  for (const t of TIERS) {
    const entitlements: PlanEntitlements = {
      leadCapPerMonth: t.leadCap,
      seats:           t.seats,
      clientOrgs:      t.clients,
    };
    // Ten months for twelve — the discount that makes annual worth prepaying.
    const byCycle: Array<[BillingCycle, number]> = [
      ["monthly", t.monthly],
      ["yearly",  t.monthly * 10],
    ];
    for (const [cycle, rupees] of byCycle) {
      const key = `${t.slug}_${cycle}`;
      out[key] = {
        key,
        name:           t.name,
        cycle,
        amountPaise:    rupees * 100,
        features:       [`Up to ${t.leadCap.toLocaleString("en-IN")} leads/month`, ...t.features],
        entitlements,
        razorpayPlanId: razorpayPlanIdFor(t.slug, cycle),
      };
    }
  }
  return out;
}

export const PLAN_CATALOG: Record<PlanKey, PlanDef> = buildCatalog();

/** Every plan key, in ladder order. */
export const PLAN_KEYS: PlanKey[] = Object.keys(PLAN_CATALOG);

/** Monthly plans only, for rendering the pricing grid. */
export const MONTHLY_PLAN_KEYS: PlanKey[] =
  PLAN_KEYS.filter((k) => PLAN_CATALOG[k].cycle === "monthly");

/** Individual (non-agency) monthly plans. */
export const INDIVIDUAL_MONTHLY_KEYS: PlanKey[] =
  MONTHLY_PLAN_KEYS.filter((k) => PLAN_CATALOG[k].entitlements.clientOrgs === 0);

/** Agency monthly plans, smallest first. */
export const AGENCY_MONTHLY_KEYS: PlanKey[] =
  MONTHLY_PLAN_KEYS.filter((k) => PLAN_CATALOG[k].entitlements.clientOrgs > 0);

/**
 * Smallest agency plan that covers `clientCount` businesses.
 *
 * This is what stops an agency with 8 clients being told to buy a 15-client
 * plan: the tiers are close enough together that the answer is the 10.
 * Returns null when the count exceeds every tier — that is a sales conversation,
 * not a self-serve checkout.
 */
export function agencyPlanFor(clientCount: number): PlanDef | null {
  for (const k of AGENCY_MONTHLY_KEYS) {
    const p = PLAN_CATALOG[k];
    if (p.entitlements.clientOrgs >= clientCount) return p;
  }
  return null;
}

/** Plans that unlock agency mode (manage separate client businesses). */
export function isAgencyPlan(planKey: string | null | undefined): boolean {
  return getEntitlements(planKey).clientOrgs > 0;
}

/**
 * How many billing cycles to request when creating a Razorpay subscription.
 *
 * Razorpay has no open-ended subscription: total_count must be at least 1, and a
 * subscription can run at most 100 years. Checkout used to send 0, commented
 * "recurring until cancelled" — Razorpay rejects that ("The total count must be at
 * least 1"), so subscriptions.create failed and no customer could ever pay.
 *
 * Ten years is effectively "until cancelled" for this product while staying far
 * inside the limit, and it is the same commitment on either cycle. It is a ceiling,
 * not a term: a customer can still cancel at any time.
 */
export const SUBSCRIPTION_YEARS = 10;

export function subscriptionTotalCount(cycle: BillingCycle): number {
  return cycle === "yearly" ? SUBSCRIPTION_YEARS : SUBSCRIPTION_YEARS * 12;
}

export function getPlan(key: string): PlanDef | null {
  return PLAN_CATALOG[key as PlanKey] ?? null;
}

// ── Subscription-status access control ──────────────────────────────────────
// SINGLE SOURCE OF TRUTH for which statuses block app access + paid outreach.
// Imported by BOTH the dashboard gate ((dashboard)/layout.tsx) AND the lead
// pipeline (core/billing/usage.ts) — never duplicate this list. Only ACTIVE is
// allowed; CREATED = awaiting first payment, so it counts as not-yet-paid.
export const BLOCKED_SUBSCRIPTION_STATUSES: ReadonlySet<SubscriptionStatus> = new Set<SubscriptionStatus>([
  "CREATED", "HALTED", "CANCELLED", "COMPLETED", "EXPIRED",
]);

/**
 * True when an org may NOT receive paid outreach (AI / WhatsApp / SMS): it has no
 * subscription row, or its status is in BLOCKED_SUBSCRIPTION_STATUSES.
 */
export function isOutreachBlocked(status: SubscriptionStatus | null | undefined): boolean {
  return !status || BLOCKED_SUBSCRIPTION_STATUSES.has(status);
}

/**
 * True when an org may USE the app: it has an ACTIVE paid subscription, OR it is
 * still inside its free self-serve trial. This is the SINGLE gate for dashboard
 * access — an org with no subscription but an unexpired trial still gets in.
 * Razorpay-ACTIVE orgs go through the exact same gate.
 */
export function hasAccess(
  status: SubscriptionStatus | null | undefined,
  trialEndsAt: Date | null | undefined,
): boolean {
  if (status === "ACTIVE") return true;
  return !!trialEndsAt && Date.now() < trialEndsAt.getTime();
}

// Default entitlements for orgs with NO resolvable plan (no/blocked subscription).
// leadCapPerMonth: 0 = "no paid outreach" — defense-in-depth so an unsubscribed org
// never spends on leads even if the status gate is somehow bypassed. The PRIMARY
// gate is isOutreachBlocked(); this just guarantees zero spend as a backstop.
const DEFAULT_ENTITLEMENTS: PlanEntitlements = { leadCapPerMonth: 0, seats: 1, clientOrgs: 0 };

/** Resolve the enforced limits for a plan key (from a Subscription.planKey). */
export function getEntitlements(planKey: string | null | undefined): PlanEntitlements {
  const plan = planKey ? PLAN_CATALOG[planKey as PlanKey] : null;
  return plan?.entitlements ?? DEFAULT_ENTITLEMENTS;
}

/** Format paise as a human-readable rupee string, e.g. "₹999" */
export function fmtPaise(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

