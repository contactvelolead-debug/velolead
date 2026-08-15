/**
 * Routes an incoming lead to a salesperson based on the org's routing config.
 *
 * Config lives in Organization.config.routing (same JSON-config pattern as
 * Organization.config.followUp used by scheduleFollowUps).
 *
 * Config shape:
 * {
 *   "strategy": "ROUND_ROBIN" | "BY_AREA" | "BY_LEAD_TYPE",
 *   "areaRules":  [{ "match": "110001", "userId": "usr_..." }, ...],
 *   "typeRules":  [{ "keyword": "villa", "userId": "usr_..." }, ...]
 * }
 *
 * Rules are tried in order; first match wins. BY_AREA and BY_LEAD_TYPE fall
 * back to round-robin when no rule matches. ROUND_ROBIN picks the rep with
 * the fewest leads assigned in the last 30 days (tiebreak: oldest last assignment).
 *
 * Returns null when the org has no salespeople (no assignment possible).
 */
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";

// ── Config types ───────────────────────────────────────────────────────────────

export type RoutingStrategy = "ROUND_ROBIN" | "BY_AREA" | "BY_LEAD_TYPE";

export interface AreaRule  { match: string;   userId: string }
export interface TypeRule  { keyword: string; userId: string }

export interface RoutingConfig {
  strategy:   RoutingStrategy;
  areaRules?: AreaRule[];
  typeRules?: TypeRule[];
}

export function resolveRoutingConfig(orgConfig: unknown): RoutingConfig {
  const raw = (orgConfig as Record<string, unknown> | null)?.routing as
    Partial<RoutingConfig> | undefined;
  return {
    strategy:   raw?.strategy  ?? "ROUND_ROBIN",
    areaRules:  raw?.areaRules ?? [],
    typeRules:  raw?.typeRules ?? [],
  };
}

// ── Main entry point ──────────────────────────────────────────────────────────

export async function routeLead(lead: {
  id:         string;
  orgId:      string;
  rawPayload: unknown;
}): Promise<{ userId: string; strategy: RoutingStrategy } | null> {
  // Load all users in the org (any role — org may have multi-role teams)
  const users = await db.user.findMany({
    where:  { orgId: lead.orgId },
    select: { id: true },
    orderBy: { createdAt: "asc" }, // stable order for round-robin tiebreaks
  });

  if (users.length === 0) return null;

  const userIds = users.map((u) => u.id);

  // Single user — no routing needed
  if (userIds.length === 1) {
    return { userId: userIds[0], strategy: "ROUND_ROBIN" };
  }

  // Load routing config from org
  const org = await db.organization.findUnique({
    where:  { id: lead.orgId },
    select: { config: true },
  });
  const cfg = resolveRoutingConfig(org?.config);

  // ── BY_AREA ───────────────────────────────────────────────────────────────
  if (cfg.strategy === "BY_AREA" && cfg.areaRules && cfg.areaRules.length > 0) {
    const matched = matchByArea(lead.rawPayload, cfg.areaRules, userIds);
    if (matched) {
      logger.info({ leadId: lead.id, userId: matched, strategy: "BY_AREA" }, "routing: matched by area");
      return { userId: matched, strategy: "BY_AREA" };
    }
    logger.info({ leadId: lead.id }, "routing: BY_AREA — no rule matched, falling back to round-robin");
  }

  // ── BY_LEAD_TYPE ──────────────────────────────────────────────────────────
  if (cfg.strategy === "BY_LEAD_TYPE" && cfg.typeRules && cfg.typeRules.length > 0) {
    const matched = matchByType(lead.rawPayload, cfg.typeRules, userIds);
    if (matched) {
      logger.info({ leadId: lead.id, userId: matched, strategy: "BY_LEAD_TYPE" }, "routing: matched by lead type");
      return { userId: matched, strategy: "BY_LEAD_TYPE" };
    }
    logger.info({ leadId: lead.id }, "routing: BY_LEAD_TYPE — no rule matched, falling back to round-robin");
  }

  // ── ROUND_ROBIN (default + fallback) ─────────────────────────────────────
  const userId = await roundRobin(lead.orgId, userIds);
  logger.info({ leadId: lead.id, userId, strategy: "ROUND_ROBIN" }, "routing: round-robin");
  return { userId, strategy: "ROUND_ROBIN" };
}

// ── Strategy implementations ──────────────────────────────────────────────────

function matchByArea(
  rawPayload: unknown,
  rules: AreaRule[],
  validUserIds: string[],
): string | null {
  const p = toObj(rawPayload);
  const pincode = str(p.pincode ?? p.zip_code ?? p.postal_code ?? p.zip ?? "");
  const city    = str(p.city ?? p.location ?? p.area ?? "");

  for (const rule of rules) {
    if (!validUserIds.includes(rule.userId)) continue;
    const match = rule.match.toLowerCase();
    if (pincode && pincode.includes(match)) return rule.userId;
    if (city    && city.includes(match))    return rule.userId;
  }
  return null;
}

function matchByType(
  rawPayload: unknown,
  rules: TypeRule[],
  validUserIds: string[],
): string | null {
  const p    = toObj(rawPayload);
  const text = [p.message, p.enquiry, p.notes, p.description, p.comment, p.requirement]
    .filter(Boolean)
    .map(String)
    .join(" ")
    .toLowerCase();

  if (!text) return null;

  for (const rule of rules) {
    if (!validUserIds.includes(rule.userId)) continue;
    if (text.includes(rule.keyword.toLowerCase())) return rule.userId;
  }
  return null;
}

async function roundRobin(orgId: string, userIds: string[]): Promise<string> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000); // 30-day window

  // Count leads assigned per user + find their most recent assignment time
  const rows = await db.lead.groupBy({
    by:    ["assignedToId"],
    where: { orgId, assignedToId: { in: userIds }, assignedAt: { gte: since } },
    _count: { id: true },
    _max:   { assignedAt: true },
  });

  type Stats = { count: number; lastAt: number };
  const map = new Map<string, Stats>();

  for (const row of rows) {
    if (row.assignedToId) {
      map.set(row.assignedToId, {
        count:  row._count.id,
        lastAt: row._max.assignedAt?.getTime() ?? 0,
      });
    }
  }

  // Sort: fewest assigned first; tiebreak on oldest last-assignment
  const sorted = [...userIds].sort((a, b) => {
    const sa = map.get(a) ?? { count: 0, lastAt: 0 };
    const sb = map.get(b) ?? { count: 0, lastAt: 0 };
    return sa.count !== sb.count
      ? sa.count  - sb.count
      : sa.lastAt - sb.lastAt;
  });

  return sorted[0];
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function toObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function str(v: unknown): string {
  return typeof v === "string" ? v.toLowerCase().trim() : "";
}
