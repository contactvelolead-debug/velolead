import { env } from "@/lib/env";
import type { SubscriptionStatus } from "@prisma/client";

// ── Plan catalog ───────────────────────────────────────────────────────────────
// Hardcoded source of truth for plan metadata. The razorpayPlanId() getter is
// lazy so the env module is read after server startup, not at import time.
//
// To add a new plan:
//   1. Create it in dashboard.razorpay.com → Subscriptions → Plans
//   2. Add a new RAZORPAY_PLAN_* env var
//   3. Add an entry here

// Paid, self-serve plan keys — including Agency. The Agency tier becomes
// self-serve the moment its Razorpay plan IDs are configured; until then the
// billing UI falls back to "contact sales" on its own (see razorpayPlanId()).
// That is deliberate: it works for the first 10 agencies onboarded by hand AND
// for the thousandth, with no code change in between.
export type PlanKey =
  | "starter_monthly"
  | "starter_yearly"
  | "growth_monthly"
  | "growth_yearly"
  | "team_monthly"
  | "team_yearly"
  | "agency_monthly"
  | "agency_yearly";

export type BillingCycle = "monthly" | "yearly";

/** Enforced limits for a plan. Resolved per-org via getEntitlements(). */
export interface PlanEntitlements {
  /** Max leads auto-responded to per calendar month (fair-use ceiling). Every
   *  plan sets a finite number — no plan is uncapped. (null stays only as a
   *  defensive type for the no-plan default, which resolves to 0, not unlimited.)
   *  On an agency plan this is POOLED across the agency and all its clients. */
  leadCapPerMonth: number | null;
  /** Max users (members + pending invites). Pooled across an agency's orgs. */
  seats: number;
  /**
   * Max CLIENT businesses this plan may manage. 0 = agency mode not included.
   *
   * This is the AGENCY PRICING UNIT. Agencies are deliberately NOT priced per
   * seat: a per-seat model charges them more every time they hire, even when
   * the work (and our cost) is unchanged — which is why the agency market
   * prices on client accounts instead. We follow that: seats are generous and
   * incidental; client slots are what an agency actually buys.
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

// Fair-use ceiling for the Team plan. Set well ABOVE normal broker/SME volume but
// BELOW the point where WhatsApp + Claude COGS would exceed the flat ₹4,999/mo and
// turn the plan gross-margin-negative. No plan is ever truly "unlimited". Change
// the number HERE and both Team plans + their displayed feature copy follow.
export const TEAM_FAIR_USE_CAP = 5000;

// Lead cap for the mid Growth tier (between Starter's cap and Team's 5,000). Sized
// so COGS (Haiku + WhatsApp utility templates) stays comfortably under ₹2,499/mo at
// realistic engagement. Change HERE and both Growth plans + their copy follow.
export const GROWTH_LEAD_CAP = 2000;

// Starter lead cap. Nudged 500 → 750 so the ladder (750 → 2,000 → 5,000) has no
// cliff. Drives both Starter plans' enforced cap AND their displayed feature copy.
export const STARTER_LEAD_CAP = 750;

// ── Agency tier ───────────────────────────────────────────────────────────────
// Sized from two constraints:
//
//  1. MARGIN AT THE CAP. Blended COGS is ≈ ₹0.81/lead (WhatsApp utility
//     templates + GST + BSP markup, plus Claude Haiku on the reply path; the AI
//     conversation itself rides the free 24h service window). At 6,000 leads
//     that is ≈ ₹4,860 against ₹9,999 — still above 50% gross margin even if an
//     agency runs the plan flat out. Sizing the cap by "what sounds generous"
//     instead is how a plan quietly goes margin-negative at full utilisation.
//
//  2. WHAT AN AGENCY ACTUALLY RESELLS. 10 client businesses at ₹9,999 is
//     ≈ ₹1,000/client wholesale; agencies retail the same seat at ₹3,000–5,000,
//     so the spread is theirs. Slots — not seats — are the unit they buy.
//
// SEATS ARE DELIBERATELY GENEROUS. Charging an agency more each time it hires
// punishes the thing we want (more clients served), so seats are set well past
// realistic staffing and clientOrgs does the monetising.
export const AGENCY_LEAD_CAP    = 6000;
export const AGENCY_CLIENT_SLOTS = 10;
export const AGENCY_SEATS        = 25;

const AGENCY_FEATURES = [
  `Manage up to ${AGENCY_CLIENT_SLOTS} client businesses`,
  `${AGENCY_LEAD_CAP.toLocaleString("en-IN")} leads/month pooled across all clients`,
  `Up to ${AGENCY_SEATS} team members`,
  "Isolated dashboard + analytics per client",
  "Roll-up view across your whole book",
  "All Team features",
];

export const PLAN_CATALOG: Record<PlanKey, PlanDef> = {
  starter_monthly: {
    key:           "starter_monthly",
    name:          "Starter",
    cycle:         "monthly",
    amountPaise:   99900, // ₹999/month
    features: [
      `Up to ${STARTER_LEAD_CAP.toLocaleString("en-IN")} leads/month`,
      "1 user",
      "WhatsApp auto-response",
      "Hinglish AI qualifying",
      "Analytics dashboard",
    ],
    entitlements:  { leadCapPerMonth: STARTER_LEAD_CAP, seats: 1, clientOrgs: 0 },
    razorpayPlanId: () => env.RAZORPAY_PLAN_STARTER_MONTHLY,
  },

  starter_yearly: {
    key:           "starter_yearly",
    name:          "Starter",
    cycle:         "yearly",
    amountPaise:   999900, // ₹9,999/year (≈ 2 months free)
    features: [
      `Up to ${STARTER_LEAD_CAP.toLocaleString("en-IN")} leads/month`,
      "1 user",
      "WhatsApp auto-response",
      "Hinglish AI qualifying",
      "Analytics dashboard",
    ],
    entitlements:  { leadCapPerMonth: STARTER_LEAD_CAP, seats: 1, clientOrgs: 0 },
    razorpayPlanId: () => env.RAZORPAY_PLAN_STARTER_YEARLY,
  },

  growth_monthly: {
    key:           "growth_monthly",
    name:          "Growth",
    cycle:         "monthly",
    amountPaise:   249900, // ₹2,499/month
    features: [
      `Up to ${GROWTH_LEAD_CAP.toLocaleString("en-IN")} leads/month`,
      "Up to 3 team members",
      "All Starter features",
      "Multiple salespeople + lead routing",
    ],
    entitlements:  { leadCapPerMonth: GROWTH_LEAD_CAP, seats: 3, clientOrgs: 0 },
    razorpayPlanId: () => env.RAZORPAY_PLAN_GROWTH_MONTHLY,
  },

  growth_yearly: {
    key:           "growth_yearly",
    name:          "Growth",
    cycle:         "yearly",
    amountPaise:   2499900, // ₹24,999/year (≈ 2 months free)
    features: [
      `Up to ${GROWTH_LEAD_CAP.toLocaleString("en-IN")} leads/month`,
      "Up to 3 team members",
      "All Starter features",
      "Multiple salespeople + lead routing",
    ],
    entitlements:  { leadCapPerMonth: GROWTH_LEAD_CAP, seats: 3, clientOrgs: 0 },
    razorpayPlanId: () => env.RAZORPAY_PLAN_GROWTH_YEARLY,
  },

  team_monthly: {
    key:           "team_monthly",
    name:          "Team",
    cycle:         "monthly",
    amountPaise:   499900, // ₹4,999/month
    features: [
      `Fair use: up to ${TEAM_FAIR_USE_CAP.toLocaleString("en-IN")} leads/month`,
      "Up to 5 team members",
      "All Starter features",
      "Multiple salespeople + lead routing",
      "Priority WhatsApp support",
    ],
    entitlements:  { leadCapPerMonth: TEAM_FAIR_USE_CAP, seats: 5, clientOrgs: 0 },
    razorpayPlanId: () => env.RAZORPAY_PLAN_TEAM_MONTHLY,
  },

  team_yearly: {
    key:           "team_yearly",
    name:          "Team",
    cycle:         "yearly",
    amountPaise:   4999900, // ₹49,999/year (≈ 2 months free)
    features: [
      `Fair use: up to ${TEAM_FAIR_USE_CAP.toLocaleString("en-IN")} leads/month`,
      "Up to 5 team members",
      "All Starter features",
      "Multiple salespeople + lead routing",
      "Priority WhatsApp support",
    ],
    entitlements:  { leadCapPerMonth: TEAM_FAIR_USE_CAP, seats: 5, clientOrgs: 0 },
    razorpayPlanId: () => env.RAZORPAY_PLAN_TEAM_YEARLY,
  },

  agency_monthly: {
    key:           "agency_monthly",
    name:          "Agency",
    cycle:         "monthly",
    amountPaise:   999900, // ₹9,999/month
    features:      AGENCY_FEATURES,
    entitlements:  {
      leadCapPerMonth: AGENCY_LEAD_CAP,
      seats:           AGENCY_SEATS,
      clientOrgs:      AGENCY_CLIENT_SLOTS,
    },
    razorpayPlanId: () => env.RAZORPAY_PLAN_AGENCY_MONTHLY,
  },

  agency_yearly: {
    key:           "agency_yearly",
    name:          "Agency",
    cycle:         "yearly",
    amountPaise:   9999900, // ₹99,999/year (≈ 2 months free)
    features:      AGENCY_FEATURES,
    entitlements:  {
      leadCapPerMonth: AGENCY_LEAD_CAP,
      seats:           AGENCY_SEATS,
      clientOrgs:      AGENCY_CLIENT_SLOTS,
    },
    razorpayPlanId: () => env.RAZORPAY_PLAN_AGENCY_YEARLY,
  },
};

/** Plans that unlock agency mode (manage separate client businesses). */
export function isAgencyPlan(planKey: string | null | undefined): boolean {
  return getEntitlements(planKey).clientOrgs > 0;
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

