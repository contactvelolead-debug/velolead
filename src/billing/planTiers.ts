/**
 * The plan ladder, as data.
 *
 * The catalog in plans.ts is GENERATED from this table. Sixteen hand-written
 * plan objects drift out of step; one table does not. Change a price or a cap
 * here and the plan, its yearly twin, its displayed copy and its enforced limits
 * all follow together.
 *
 * ── How these numbers were set (measured, not guessed) ───────────────────────
 * Cost per lead is now CLAUDE ONLY. Every production org sends through its own
 * WhatsApp credentials — self-managed Gupshup, or its own Meta app — and
 * resolveWaTransport refuses the env fallback in production, so Meta bills the
 * customer directly and no message cost lands on us. The earlier figures on this
 * table (₹1.89 realistic / ₹3.98 extreme) bundled that messaging spend, and kept
 * the caps far tighter than the economics actually require.
 *
 * Measured against the real prompts on Haiku 4.5 ($1/M in, $5/M out) — classify
 * system 1,304 tokens, conversation-reply system ~1,194, inbound screen 537:
 *
 *   a lead who never replies (~65%)   ₹0     — no Claude call is made at all
 *   a lead who replies                ₹1.51  — ~4 qualify runs after burst dedup
 *   realistic blended                 ₹0.53
 *   extreme  50% reply, 14 messages   ₹2.00  — ~10 runs on a long transcript
 *
 * Every cap below is sized to keep gross margin above 55% at the EXTREME case.
 * The cap is also the hard cost ceiling rather than a marketing number: past it,
 * getLeadUsage() returns billingBlocked and the reply path spends zero, so the
 * worst case really is cap × cost and cannot run past it.
 *
 * ── Against the market ───────────────────────────────────────────────────────
 * AiSensy opens at ₹1,500 and its Pro tier is ₹3,200; Wati and Interakt are
 * comparable. Those are messaging tools, and their customer separately tops up a
 * WhatsApp wallet and does the replying themselves. Here the message cost is
 * inside the price and the replying is the product. Starter therefore matches
 * their entry price with a tighter cap, rather than undercutting it with a cap
 * that would lose money on every lead.
 */

export type BillingCycle = "monthly" | "yearly";

export interface Tier {
  /** Used for the plan key and the Razorpay env var name. Lower-case, no spaces. */
  slug:     string;
  name:     string;
  /** Rupees per month. The yearly plan bills ten months — two free. */
  monthly:  number;
  leadCap:  number;
  seats:    number;
  /** 0 = not an agency plan. */
  clients:  number;
  features: string[];
}

export const INDIVIDUAL_TIERS: Tier[] = [
  {
    slug: "starter", name: "Starter", monthly: 1499, leadCap: 100, seats: 1, clients: 0,
    features: [
      "Every lead answered in under a minute",
      "AI qualifying in Hindi and Hinglish",
      "Hot leads pushed to your WhatsApp",
      "Appointment booking",
      "Analytics dashboard",
    ],
  },
  {
    slug: "growth", name: "Growth", monthly: 3499, leadCap: 300, seats: 3, clients: 0,
    features: [
      "Everything in Starter",
      "3 team members with lead routing",
      "Shareable performance reports",
      "Priority email support",
    ],
  },
  {
    slug: "scale", name: "Scale", monthly: 6999, leadCap: 600, seats: 6, clients: 0,
    features: [
      "Everything in Growth",
      "6 team members",
      "Higher lead volume",
      "Priority support",
    ],
  },
];

/**
 * Agency pricing is graduated on CLIENT BUSINESSES — the unit an agency actually
 * buys. The per-business rate falls as they grow (₹2,833 → ₹2,800 → ₹2,600 →
 * ₹2,533 → ₹2,320 → ₹2,150), so adding a client is always cheaper than the last
 * one and never triggers a renegotiation.
 *
 * Tiers sit close enough together that an agency with 8 businesses buys the
 * 10-slot plan instead of paying for 15. Fixed far-apart tiers are what leave an
 * agency with 8 clients, or 30, without a sensible option.
 *
 * ── Why the ladder starts at THREE clients, not one ───────────────────────
 * ₹13,999 is a large first cheque for an agency that has not seen the product
 * work, and there was no rung below it — so the honest entry point had to come
 * down. But a ONE-client agency tier cannot exist at a sane price: the agency
 * per-business lead cap is ~2.5x the individual one, so a 1-client plan priced
 * near ₹3,000 would beat Growth (₹3,499 for 300 leads) on leads-per-rupee and
 * every single-business customer would buy it instead. At three clients that
 * arbitrage closes, because using the slots needs three separate WhatsApp
 * numbers and three separate Meta onboardings — something one business cannot
 * manufacture for itself.
 *
 * Agency 3 holds the margin floor below: 1,500 leads at the ₹2.00 extreme costs
 * ₹3,000 against ₹8,499 of revenue, so ~65% gross — the same band as every tier
 * above it.
 *
 * ── Why the agency caps are ~2.5x the individual ones, per business ──────────
 * These sold ~200 leads per client business per month. We sell to LEAD-GEN
 * agencies: a single Meta campaign for one SME routinely produces 200–500 leads
 * a month, so that cap was reachable in a normal month — and hitting it does not
 * degrade gracefully, it PAUSES outreach on somebody's client mid-month. For an
 * individual plan a cap is an upgrade prompt; for an agency it is an outage on a
 * business they are answerable to, and it is the one failure most likely to end
 * the relationship. At ~500 leads per business the extreme case still leaves
 * >60% margin, so the tight caps were buying nothing.
 *
 * The per-business cap tapers as tiers grow (500 → 400), because the per-business
 * PRICE tapers too (₹2,800 → ₹2,150). Holding both flat would have made the top
 * tier the thinnest one.
 *
 * Seats are deliberately generous: charging an agency more every time it hires
 * punishes exactly the growth we want to fund. Client slots do the monetising.
 */
export const AGENCY_TIERS: Tier[] = [
  { slug: "agency3",  name: "Agency 3",  monthly:  8499, leadCap:  1500, seats:  9, clients: 3,  features: [] },
  { slug: "agency5",  name: "Agency 5",  monthly: 13999, leadCap:  2500, seats: 15, clients: 5,  features: [] },
  { slug: "agency10", name: "Agency 10", monthly: 25999, leadCap:  5000, seats: 25, clients: 10, features: [] },
  { slug: "agency15", name: "Agency 15", monthly: 37999, leadCap:  7000, seats: 35, clients: 15, features: [] },
  { slug: "agency25", name: "Agency 25", monthly: 57999, leadCap: 11000, seats: 55, clients: 25, features: [] },
  { slug: "agency40", name: "Agency 40", monthly: 85999, leadCap: 16000, seats: 85, clients: 40, features: [] },
];

function agencyFeatures(t: Tier): string[] {
  return [
    `Manage up to ${t.clients} client businesses`,
    `${t.leadCap.toLocaleString("en-IN")} leads/month pooled across all clients`,
    `Up to ${t.seats} team members`,
    "A separate dashboard and analytics for every client",
    "Roll-up view across your whole book",
    "Everything in Scale, for each client",
  ];
}

/** The full ladder: individual tiers first, then agency, smallest first. */
export const TIERS: Tier[] = [
  ...INDIVIDUAL_TIERS,
  ...AGENCY_TIERS.map((t) => ({ ...t, features: agencyFeatures(t) })),
];

/** RAZORPAY_PLAN_STARTER_MONTHLY, RAZORPAY_PLAN_AGENCY10_YEARLY, … */
export function planIdEnvKey(slug: string, cycle: BillingCycle): string {
  return `RAZORPAY_PLAN_${slug.toUpperCase()}_${cycle.toUpperCase()}`;
}
