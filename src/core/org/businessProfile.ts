/**
 * Per-org Business Profile — what the org sells and what to ask new leads.
 *
 * This is the layer that makes Velolead vertical-agnostic: the AI's qualifying
 * questions and lead classification adapt to ANY business (products, services,
 * courses, SaaS, clinics, etc.), not just real estate. Stored in
 * Organization.config.business, same JSON-config pattern as `routing` / `followUp`.
 *
 * Shape (all optional — sensible generic defaults apply):
 *   config.business = {
 *     name?:             "Acme Solar",                     // defaults to org name
 *     description?:      "rooftop solar installation for homes", // what they sell
 *     qualifyingTopics?: ["which service they need", "budget", "timeline"]  // ≤3
 *   }
 *
 * No DB / env imports here so this stays trivially unit-testable and safe to
 * import from anywhere (including the accuracy harness).
 */

export interface BusinessProfile {
  /** Business name used in AI messages (falls back to the org name). */
  name: string;
  /** Free-text description of what the business sells. "" = generic framing. */
  description: string;
  /** Things the first AI message should try to learn from a lead (capped). */
  qualifyingTopics: string[];
}

/** Maximum qualifying topics surfaced to the AI. */
const MAX_QUALIFYING_TOPICS = 6;

/**
 * Minimal, DB-free shape of an Offering row (the `Offering` Prisma model).
 * Declared locally so this module never imports the Prisma client and stays
 * trivially unit-testable. The caller fetches the real rows and passes them in.
 */
export interface OfferingLike {
  name: string;
  kind: string; // "product" | "service" | "course" | "package" | "other"
  description?: string | null;
  priceText?: string | null; // owner-entered only — NEVER AI-generated
  options?: string[];
  active?: boolean;
  sortOrder?: number;
}

/** A single frequently-asked question and its owner-supplied answer. */
export interface Faq {
  q: string;
  a: string;
}

/**
 * Extended business knowledge — everything the AI may need to know about an org:
 * the profile (name/description/qualifying topics), plus the org's catalog of
 * offerings, FAQs, policies, vertical category, and whether prices may be shared.
 */
export interface BusinessKnowledge extends BusinessProfile {
  /** Vertical/category label, e.g. "real estate", "solar", "coaching". "" = unset. */
  category: string;
  /** Owner-curated Q&A the AI can answer from. */
  faqs: Faq[];
  /** Free-text policies (refunds, timings, terms). "" = none provided. */
  policies: string;
  /** Whether the AI may disclose prices to leads. Defaults to true. */
  priceDisclosure: boolean;
  /** The org's offerings, cleaned and sorted (active first, then sortOrder). */
  offerings: OfferingLike[];
}

// Generic, vertical-neutral defaults — work for any business out of the box.
export const DEFAULT_QUALIFYING_TOPICS: string[] = [
  "what exactly they are looking for (which product, service, or offering)",
  "their budget, or how soon they want to go ahead",
  "their location or the best way to reach them",
];

function cleanTopics(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
    .map((t) => t.trim())
    .slice(0, MAX_QUALIFYING_TOPICS);
}

/**
 * Resolve the effective business profile for an org. Always returns a usable
 * profile: a brand-new org with no config gets the generic defaults, so the AI
 * works for any business immediately. Real estate is just one configured vertical.
 */
export function resolveBusinessProfile(orgConfig: unknown, orgName = ""): BusinessProfile {
  const raw = (orgConfig as Record<string, unknown> | null)?.business as
    | Partial<{ name: string; description: string; qualifyingTopics: string[] }>
    | undefined;

  const name =
    typeof raw?.name === "string" && raw.name.trim()
      ? raw.name.trim()
      : orgName.trim() || "our business";

  const description = typeof raw?.description === "string" ? raw.description.trim() : "";

  const topics = cleanTopics(raw?.qualifyingTopics);

  return {
    name,
    description,
    qualifyingTopics: topics.length ? topics : DEFAULT_QUALIFYING_TOPICS,
  };
}

function cleanFaqs(v: unknown): Faq[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((item) => {
      const o = item as Partial<Faq> | null;
      const q = typeof o?.q === "string" ? o.q.trim() : "";
      const a = typeof o?.a === "string" ? o.a.trim() : "";
      return { q, a };
    })
    .filter((f) => f.q.length > 0 && f.a.length > 0);
}

function cleanOfferings(offerings: OfferingLike[] | null | undefined): OfferingLike[] {
  if (!Array.isArray(offerings)) return [];
  return offerings
    .filter((o): o is OfferingLike => !!o && typeof o.name === "string" && o.name.trim().length > 0)
    .map((o) => ({
      name: o.name.trim(),
      kind: typeof o.kind === "string" && o.kind.trim() ? o.kind.trim() : "other",
      description: typeof o.description === "string" ? o.description.trim() : null,
      priceText: typeof o.priceText === "string" ? o.priceText.trim() : null,
      options: Array.isArray(o.options)
        ? o.options.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
        : [],
      active: o.active !== false, // default true
      sortOrder: typeof o.sortOrder === "number" ? o.sortOrder : 0,
    }))
    .sort((a, b) => {
      // Active first, then by sortOrder ascending.
      if (a.active !== b.active) return a.active ? -1 : 1;
      return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    });
}

/**
 * Resolve the full business knowledge for an org. Builds on resolveBusinessProfile
 * for name/description/qualifyingTopics, then layers in the org's category, FAQs,
 * policies, price-disclosure flag, and offerings catalog.
 *
 * DB-FREE: the caller fetches `offerings` (scoped to the org) and passes them in.
 * Always returns a usable object — a brand-new org with no config gets generic
 * defaults so the AI works for any business out of the box.
 *
 * @param orgConfig  Organization.config (parsed JSON or null)
 * @param offerings  the org's Offering rows (caller fetches, org-scoped)
 * @param orgName    fallback business name
 */
export function resolveBusinessKnowledge(
  orgConfig: unknown,
  offerings: OfferingLike[] | null | undefined = [],
  orgName = "",
): BusinessKnowledge {
  const profile = resolveBusinessProfile(orgConfig, orgName);

  const raw = (orgConfig as Record<string, unknown> | null)?.business as
    | Partial<{
        category: string;
        faqs: Faq[];
        policies: string;
        priceDisclosure: boolean;
      }>
    | undefined;

  const category = typeof raw?.category === "string" ? raw.category.trim() : "";
  const policies = typeof raw?.policies === "string" ? raw.policies.trim() : "";
  const priceDisclosure = typeof raw?.priceDisclosure === "boolean" ? raw.priceDisclosure : true;

  return {
    ...profile,
    category,
    faqs: cleanFaqs(raw?.faqs),
    policies,
    priceDisclosure,
    offerings: cleanOfferings(offerings),
  };
}
