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

const MAX_ENQUIRY_CHARS = 4000;

/**
 * A second enquiry from the same phone is merged into the existing lead, and its
 * words used to be discarded with it. Appending to `message` puts them everywhere
 * the enquiry already shows. Returns null when there is nothing new to store.
 */
export function mergeEnquiry(rawPayload: unknown, later: string): Record<string, unknown> | null {
  const text = later.trim();
  if (!text) return null;
  const existing = extractEnquiry(rawPayload);
  if (existing?.includes(text)) return null; // the same text delivered again
  const base = typeof rawPayload === "object" && rawPayload ? (rawPayload as Record<string, unknown>) : {};
  const message = existing ? `${existing}\n\nLater enquiry: ${text}` : text;
  return { ...base, message: message.slice(0, MAX_ENQUIRY_CHARS) };
}

/** Extract a plain-text enquiry summary from the raw webhook payload. */
export function extractEnquiry(rawPayload: unknown): string | null {
  if (typeof rawPayload !== "object" || !rawPayload) return null;
  const msg = (rawPayload as Record<string, unknown>).message;
  return typeof msg === "string" && msg.trim() ? msg.trim() : null;
}
