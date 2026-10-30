/**
 * All reads and writes are scoped to an orgId.
 * No function may return rows from another org — this is enforced at the query
 * level (not just by trusting the caller to filter afterward).
 */
import { db } from "@/db/prisma";
import type { LeadStatus, Prisma, ReachabilityStatus } from "@prisma/client";

/** The fields the lead lists render. Shared so findMany and findPaused merge cleanly. */
const LIST_SELECT = {
  id: true, name: true, email: true, phone: true,
  status: true, firstResponseAt: true, createdAt: true,
  reachabilityStatus: true, score: true, rawPayload: true,
  aiPausedAt: true, // human takeover — the lists badge these (TakeoverBadge)
  source: { select: { type: true } }, // for the "where did this lead come from" badge
} satisfies Prisma.LeadSelect;

/**
 * The newest leads plus any paused lead older than them, without duplicates —
 * so a lead waiting on the owner always reaches the list. Newest-first order is
 * kept for the first part; the pages re-rank anyway.
 */
export function withPausedLeads<T extends { id: string }>(newest: T[], paused: T[]): T[] {
  const seen = new Set(newest.map((l) => l.id));
  return [...newest, ...paused.filter((l) => !seen.has(l.id))];
}

export const leadRepo = {
  // ── reads ──────────────────────────────────────────────────────────────────

  /** Returns null (not a 404) if the lead doesn't exist in this org. */
  findById: (orgId: string, id: string) =>
    db.lead.findFirst({
      where: { id, orgId }, // findFirst not findUnique — enforces the org scope
    }),

  findByIdWithConversation: (orgId: string, id: string) =>
    db.lead.findFirst({
      where:   { id, orgId },
      include: {
        conversation: {
          include: { messages: { orderBy: { sentAt: "asc" } } },
        },
      },
    }),

  findByProviderLeadId: (orgId: string, providerLeadId: string) =>
    db.lead.findUnique({
      where:  { orgId_providerLeadId: { orgId, providerLeadId } },
      select: { id: true },
    }),

  findMany: (
    orgId: string,
    opts: { take?: number; orderBy?: Prisma.LeadOrderByWithRelationInput } = {}
  ) =>
    db.lead.findMany({
      where:   { orgId },
      orderBy: opts.orderBy ?? { createdAt: "desc" },
      take:    opts.take    ?? 100,
      select:  LIST_SELECT,
    }),

  /**
   * Every lead a person has taken over (AI paused), however old. The lists show
   * the newest 100 leads, so a paused lead older than that used to get no badge
   * and no place in "Waiting for you" — a customer waiting on the owner, hidden.
   * Same shape as findMany so the pages can merge the two.
   */
  findPaused: (orgId: string) =>
    db.lead.findMany({
      where:   { orgId, aiPausedAt: { not: null } },
      orderBy: { aiPausedAt: "desc" },
      take:    200, // a bound, not a page — far beyond what one owner hand-handles
      select:  LIST_SELECT,
    }),

  // ── writes ─────────────────────────────────────────────────────────────────

  create: (data: Prisma.LeadCreateInput) =>
    db.lead.create({ data, select: { id: true } }),

  updateStatus: (orgId: string, id: string, status: LeadStatus) =>
    db.lead.updateMany({ where: { id, orgId }, data: { status } }),

  updateReachability: (orgId: string, id: string, reachabilityStatus: ReachabilityStatus) =>
    db.lead.updateMany({ where: { id, orgId }, data: { reachabilityStatus } }),

  // Scalar fields only. updateMany cannot perform relation writes (connect /
  // disconnect) and Prisma rejects them at runtime, not compile time — so the type
  // is the unchecked many-input, which has no relation fields. Set the foreign key
  // directly instead, e.g. { assignedToId }.
  update: (orgId: string, id: string, data: Prisma.LeadUncheckedUpdateManyInput) =>
    db.lead.updateMany({ where: { id, orgId }, data }),
};
