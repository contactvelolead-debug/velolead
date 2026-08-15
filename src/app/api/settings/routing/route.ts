/**
 * GET  /api/settings/routing  — return current routing config for the org
 * PUT  /api/settings/routing  — update routing config (merged into org.config.routing)
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/auth/currentUser";
import { requireAdmin, AdminRequiredError } from "@/auth/requireAdmin";
import { db } from "@/db/prisma";
import { resolveRoutingConfig } from "@/core/routing/routeLead";

export const dynamic = "force-dynamic";

const areaRuleSchema = z.object({ match: z.string().min(1), userId: z.string().min(1) });
const typeRuleSchema = z.object({ keyword: z.string().min(1), userId: z.string().min(1) });

const schema = z.object({
  strategy:  z.enum(["ROUND_ROBIN", "BY_AREA", "BY_LEAD_TYPE"]),
  areaRules: z.array(areaRuleSchema).optional(),
  typeRules: z.array(typeRuleSchema).optional(),
});

export async function GET() {
  const session = await getCurrentUser();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const org = await db.organization.findUnique({
    where:  { id: session.org.id },
    select: { config: true },
  });
  return NextResponse.json(resolveRoutingConfig(org?.config));
}

export async function PUT(req: NextRequest) {
  // ADMIN-only: routing config governs how every lead is distributed to the team.
  let session;
  try {
    session = await requireAdmin();
  } catch (err) {
    if (err instanceof AdminRequiredError) {
      return NextResponse.json({ error: "Forbidden — admins only" }, { status: 403 });
    }
    // requireOrg's unauthenticated redirect (or any unexpected error) → 401 for an API client.
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = schema.safeParse(await req.json());
  if (!body.success) {
    return NextResponse.json({ error: body.error.flatten() }, { status: 400 });
  }

  // Merge routing config into the existing org.config JSON
  const org = await db.organization.findUnique({
    where:  { id: session.org.id },
    select: { config: true },
  });
  const existing = (org?.config ?? {}) as Record<string, unknown>;
  const updated  = { ...existing, routing: body.data };

  await db.organization.update({
    where: { id: session.org.id },
    data:  { config: updated },
  });

  return NextResponse.json({ ok: true, routing: body.data });
}
