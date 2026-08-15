/**
 * DB-backed convenience around resolveBusinessKnowledge: fetches an org's ACTIVE
 * offerings (catalog) and assembles the full BusinessKnowledge the AI prompts use.
 *
 * STRICT ISOLATION: takes exactly ONE orgId and scopes the Offering query to it.
 * It never fetches or merges another org's offerings — one org's AI is grounded
 * only in that org's own catalog.
 *
 * Inactive offerings are excluded here so the AI never surfaces a retired item.
 * resolveBusinessKnowledge itself stays DB-free (unit-testable); this is the thin
 * DB layer the pipeline calls.
 */
import { db } from "@/db/prisma";
import { resolveBusinessKnowledge, type BusinessKnowledge } from "@/core/org/businessProfile";

export async function loadBusinessKnowledge(org: {
  id: string;
  name: string;
  config: unknown;
}): Promise<BusinessKnowledge> {
  const offerings = await db.offering.findMany({
    where:   { orgId: org.id, active: true }, // org-scoped, active only
    orderBy: { sortOrder: "asc" },
  });
  return resolveBusinessKnowledge(org.config, offerings, org.name);
}
