/**
 * Rank an org's leads for the "call these N now" surface.
 *
 * Priority order:
 *   1. Classification  (HOT > WARM > COLD > unclassified/new)
 *   2. Reachability    (VALID > UNKNOWN > SUSPECT)
 *   3. Recency         (newer first)
 *
 * In Set-A most leads have no reply yet, so classification is null for everyone —
 * reachability + recency decide the order. The ranking sharpens once replies arrive
 * and the AI classifier runs.
 */
import type { LeadScore, ReachabilityStatus } from "@prisma/client";

export interface RankableLead {
  id: string;
  score?: LeadScore | null;
  reachabilityStatus: ReachabilityStatus;
  createdAt: Date;
}

function scoreClass(s: LeadScore | null | undefined): number {
  if (s === "HOT")  return 3;
  if (s === "WARM") return 2;
  if (s === "COLD") return 1;
  return 0; // null = new, unclassified
}

function scoreReach(s: ReachabilityStatus): number {
  if (s === "VALID")   return 2;
  if (s === "UNKNOWN") return 1;
  return 0; // SUSPECT
}

/** Returns { top: first N, rest: remainder } — both sorted. */
export function rankLeads<T extends RankableLead>(
  leads: T[],
  topN = 3
): { top: T[]; rest: T[] } {
  const sorted = [...leads].sort((a, b) => {
    const byClass = scoreClass(b.score) - scoreClass(a.score);
    if (byClass !== 0) return byClass;

    const byReach = scoreReach(b.reachabilityStatus) - scoreReach(a.reachabilityStatus);
    if (byReach !== 0) return byReach;

    return b.createdAt.getTime() - a.createdAt.getTime(); // newer first
  });

  return { top: sorted.slice(0, topN), rest: sorted.slice(topN) };
}

/** Extract a plain-text enquiry summary from the raw webhook payload. */
export function extractEnquiry(rawPayload: unknown): string | null {
  if (typeof rawPayload !== "object" || !rawPayload) return null;
  const msg = (rawPayload as Record<string, unknown>).message;
  return typeof msg === "string" && msg.trim() ? msg.trim() : null;
}
