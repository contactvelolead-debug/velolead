/**
 * The plan ladder, as data.
 *
 * The catalog in plans.ts is GENERATED from this table. Sixteen hand-written
 * plan objects drift out of step; one table does not. Change a price or a cap
 * here and the plan, its yearly twin, its displayed copy and its enforced limits
 * all follow together.
 *
 * ── How these numbers were set (measured 27 Aug 2026, not guessed) ───────────
 * Cost per lead, using the real classify prompt (1,541 tokens) on Haiku 4.5,
 * WhatsApp template + GST, and BSP markup:
 *
 *   realistic   35% of leads reply, 5 messages each    ₹1.89
 *   heavy       50% reply, 8 messages                  ₹2.69
 *   extreme     50% reply, 14 messages                 ₹3.98
 *
 * A lead who NEVER replies is not free. It takes the first-contact template plus
 * every follow-up template, because a lead with no open 24-hour session can only
 * be reached by template — four templates before a single word is exchanged.
 * Missing that is what made an earlier version of these numbers too optimistic.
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
 * buys. The per-business rate falls as they grow (₹2,800 → ₹2,400 → ₹2,000 →
 * ₹1,700), so adding a client is always cheaper than the last one and never
 * triggers a renegotiation.
 *
 * Tiers sit close enough together that an agency with 8 businesses buys the
 * 10-slot plan instead of paying for 15. Fixed far-apart tiers are what leave an
 * agency with 8 clients, or 30, without a sensible option.
 *
 * Seats are deliberately generous: charging an agency more every time it hires
 * punishes exactly the growth we want to fund. Client slots do the monetising.
 */
export const AGENCY_TIERS: Tier[] = [
  { slug: "agency5",  name: "Agency 5",  monthly: 13999, leadCap: 1000, seats: 15, clients: 5,  features: [] },
  { slug: "agency10", name: "Agency 10", monthly: 25999, leadCap: 2000, seats: 25, clients: 10, features: [] },
  { slug: "agency15", name: "Agency 15", monthly: 37999, leadCap: 3000, seats: 35, clients: 15, features: [] },
  { slug: "agency25", name: "Agency 25", monthly: 57999, leadCap: 5000, seats: 55, clients: 25, features: [] },
  { slug: "agency40", name: "Agency 40", monthly: 85999, leadCap: 8000, seats: 85, clients: 40, features: [] },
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
