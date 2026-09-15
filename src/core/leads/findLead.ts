/**
 * Org-scoped lead lookups for inbound replies + owner commands.
 *
 * Correctness rule (multi-tenant): a lead lookup must never silently cross-match
 * across orgs. The primary entry points REQUIRE an orgId. When the deployment
 * cannot uniquely resolve the org (e.g. all tenants share one WhatsApp business
 * number), the *AcrossOrgs helpers restrict to a bounded recency window, return
 * the most-recently-contacted match, and log a warning — never a silent guess.
 */
import type { PrismaClient } from "@prisma/client";
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";

// Disambiguation window for the shared-number fallback. A reply older than this
// for an ambiguous number is dropped rather than risk attaching to the wrong org.
const AMBIGUOUS_MATCH_WINDOW_DAYS = 30;

export interface LeadRef {
  id:    string;
  orgId: string;
  name:  string | null;
  phone: string | null;
}

/**
 * Every way the same number might be stored.
 *
 * This used to build ONLY the +91 forms of the last ten digits, which meant a
 * lead stored with any other country code could never be found again: an NRI
 * enquiring on +14155551234 was looked up as +914155551234, matched nothing,
 * and their WhatsApp reply was treated as coming from a stranger — a second,
 * duplicate lead, and a conversation detached from the one the owner is
 * looking at. NRI buyers are a real segment for exactly the businesses this
 * sells to, so it was not a theoretical gap.
 *
 * The number AS STORED now always comes first. The Indian forms are added only
 * when the last ten digits actually look like an Indian mobile (they start
 * 6–9); generating them for a foreign number would invent variants that could
 * collide with a genuine Indian lead.
 */
export function phoneVariants(phoneRaw: string): string[] {
  const digits = phoneRaw.replace(/\D/g, "");
  if (!digits) return [];
  const last10 = digits.slice(-10);

  const out = new Set<string>([`+${digits}`, digits]);
  if (/^[6-9]\d{9}$/.test(last10)) {
    out.add(`+91${last10}`);
    out.add(`91${last10}`);
    out.add(last10);
  }
  return Array.from(out);
}

// ── Phone lookups ───────────────────────────────────────────────────────────

/**
 * Find a lead by phone WITHIN a single org. orgId is REQUIRED — this is the only
 * correct entry point once the org is known and it can never cross-match.
 */
export async function findLeadByPhone(
  phoneRaw: string,
  orgId: string,
  client: Pick<PrismaClient, "lead"> = db,
): Promise<LeadRef | null> {
  return client.lead.findFirst({
    where: {
      orgId,
      OR: phoneVariants(phoneRaw).map((phone) => ({ phone })),
    },
    // NEWEST first. One phone can legitimately hold several leads in an org —
    // ingestLead merges repeat enquiries only within 24h, so the same person
    // coming back next month is a new lead, by design. Without an explicit order
    // Postgres may return any of them, so a returning customer's reply could
    // land on a months-old thread: the dashboard shows the message under the
    // wrong enquiry, and the classifier reads a transcript that mixes two
    // separate conversations. Their newest lead is always the live one.
    orderBy: { createdAt: "desc" },
    select: { id: true, orgId: true, name: true, phone: true },
  });
}

/**
 * Last-resort phone lookup when the org could NOT be uniquely resolved. Restricts
 * to a bounded window, returns the most-recently-contacted match, and logs a
 * warning if candidates span more than one org. Never silently cross-matches.
 */
export async function findLeadByPhoneAcrossOrgs(
  phoneRaw: string,
  client: Pick<PrismaClient, "lead"> = db,
): Promise<LeadRef | null> {
  const since = new Date(Date.now() - AMBIGUOUS_MATCH_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const matches = await client.lead.findMany({
    where: {
      OR: phoneVariants(phoneRaw).map((phone) => ({ phone })),
      createdAt: { gte: since },
    },
    orderBy: [
      { firstResponseAt: { sort: "desc", nulls: "last" } },
      { createdAt: "desc" },
    ],
    select: { id: true, orgId: true, name: true, phone: true },
    take: 10,
  });

  return pickDisambiguated(matches, phoneVariants(phoneRaw)[2], "phone");
}

// ── Email lookup (parallel safety for inbound email replies) ─────────────────

/**
 * Last-resort email lookup for inbound email replies that lack our tracking
 * header. Same bounded-window + warn semantics as the phone fallback.
 */
export async function findLeadByEmailAcrossOrgs(
  email: string,
  client: Pick<PrismaClient, "lead"> = db,
): Promise<LeadRef | null> {
  const since = new Date(Date.now() - AMBIGUOUS_MATCH_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const matches = await client.lead.findMany({
    where: { email, createdAt: { gte: since } },
    orderBy: [
      { firstResponseAt: { sort: "desc", nulls: "last" } },
      { createdAt: "desc" },
    ],
    select: { id: true, orgId: true, name: true, phone: true },
    take: 10,
  });

  // Email replies FAIL CLOSED across tenants. Unlike the phone variant (dev-only),
  // this runs in production, and one person who emailed two businesses must not
  // have a reply delivered into whichever customer contacted them last.
  if (new Set(matches.map((m) => m.orgId)).size > 1) {
    logger.warn(
      { kind: "email", identifier: email, matchCount: matches.length },
      "email reply matched leads in more than one org — dropped rather than guessed",
    );
    return null;
  }
  return matches[0] ?? null;
}

function pickDisambiguated(
  matches: LeadRef[],
  identifier: string,
  kind: "phone" | "email",
): LeadRef | null {
  if (matches.length === 0) return null;
  const distinctOrgs = new Set(matches.map((m) => m.orgId));
  if (distinctOrgs.size > 1) {
    logger.warn(
      { kind, identifier, orgCount: distinctOrgs.size, chosenOrgId: matches[0].orgId },
      "lead lookup matched multiple orgs — choosing most-recently-contacted; register per-org WhatsApp/business numbers to disambiguate",
    );
  }
  return matches[0];
}

// ── Owner-command → lead resolution (org-scoped) ─────────────────────────────

/**
 * How far back an UNQUOTED owner command may reach for its target. An owner who
 * types "won" with no quoted alert almost always means a lead they were just
 * pinged about; reaching further back risks silently mutating a stale lead.
 */
export const OWNER_FALLBACK_WINDOW_MS = 12 * 60 * 60 * 1000; // 12 hours

/** Statuses that mean the owner already dealt with the lead (set by won/lost/called). */
const HANDLED_STATUSES = ["QUALIFIED", "CONVERTED", "DISQUALIFIED"];

/** How many recent alerts to consider before declaring the command ambiguous. */
const MAX_OWNER_CANDIDATES = 5;

export interface OwnerReplyCandidate {
  id:   string;
  name: string | null;
}

export type OwnerReplyTarget =
  /** Confident: the owner quoted our alert, or exactly one lead was in play. */
  | { kind: "matched"; leadId: string; matchedBy: "quote" | "recent" }
  /** Several recent alerts — guessing would mutate the wrong lead. Ask instead. */
  | { kind: "ambiguous"; candidates: OwnerReplyCandidate[] }
  /** Nothing alerted in the window — the command has no plausible target. */
  | { kind: "none" };

/**
 * Resolve which lead an owner command is about, SCOPED to the resolved org.
 *
 *   1. Quoted alert (context.id → the ownerWaMessageId we stored) → exact match.
 *   2. Otherwise, look at alerts from the last OWNER_FALLBACK_WINDOW_MS:
 *        • exactly one lead alerted        → match it
 *        • several, but only one UNHANDLED → match that one ("won" after "called"
 *          still works, because a handled lead stops competing for the guess)
 *        • otherwise                       → AMBIGUOUS, so the caller can ask the
 *          owner to reply-quote rather than silently mutating the wrong lead
 *
 * Every query is filtered by orgId, so an owner can never act on another org's lead.
 */
export async function resolveOwnerReplyTarget(
  orgId: string,
  contextWaId: string | undefined,
  client: Pick<PrismaClient, "event" | "lead"> = db,
): Promise<OwnerReplyTarget> {
  // 1. Exact match on the quoted alert — always wins, no time bound needed.
  if (contextWaId) {
    const ev = await client.event.findFirst({
      where:  { orgId, type: "ALERTED", meta: { path: ["ownerWaMessageId"], equals: contextWaId } },
      select: { leadId: true },
    });
    if (ev) return { kind: "matched", leadId: ev.leadId, matchedBy: "quote" };
  }

  // 2. Recent alerts only. An unquoted command must not reach back indefinitely.
  const since  = new Date(Date.now() - OWNER_FALLBACK_WINDOW_MS);
  const alerts = await client.event.findMany({
    where:   { orgId, type: "ALERTED", createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    select:  { leadId: true },
    take:    50,
  });

  // Distinct lead ids, newest first (one lead can be alerted more than once).
  const leadIds: string[] = [];
  for (const a of alerts) {
    if (!leadIds.includes(a.leadId)) leadIds.push(a.leadId);
    if (leadIds.length >= MAX_OWNER_CANDIDATES) break;
  }
  if (leadIds.length === 0) return { kind: "none" };

  // Re-scope by orgId defensively: the ids came from org-scoped events, but the
  // lead read must carry the tenant filter of its own accord.
  const leads = await client.lead.findMany({
    where:  { id: { in: leadIds }, orgId },
    select: { id: true, name: true, status: true },
  });
  if (leads.length === 0) return { kind: "none" };

  // Preserve newest-alert-first ordering (findMany gives no meaningful order here).
  const byId = new Map(leads.map((l) => [l.id, l]));
  const ordered = leadIds
    .map((id) => byId.get(id))
    .filter((l): l is (typeof leads)[number] => l !== undefined);

  if (ordered.length === 1) {
    return { kind: "matched", leadId: ordered[0].id, matchedBy: "recent" };
  }

  const unhandled = ordered.filter((l) => !HANDLED_STATUSES.includes(l.status));
  if (unhandled.length === 1) {
    return { kind: "matched", leadId: unhandled[0].id, matchedBy: "recent" };
  }

  // Two or more live candidates — refuse to guess.
  const candidates = (unhandled.length > 1 ? unhandled : ordered).map(({ id, name }) => ({ id, name }));
  logger.info(
    { orgId, candidateCount: candidates.length },
    "owner command: multiple recent alerts — asking the owner to reply-quote instead of guessing",
  );
  return { kind: "ambiguous", candidates };
}
