/**
 * GET /api/leads/export[?orgId=<client org>]
 *
 * Downloads the caller's leads as CSV.
 *
 * Authorization is requireManagedOrg, the same chokepoint the settings actions
 * use: no orgId (or your own) exports your own org; another id works only when
 * your org is the registered AGENCY parent of it. The id is never trusted — the
 * query is built from the RESOLVED orgId that comes back, so editing the query
 * string cannot reach another tenant's leads.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireManagedOrg, ManagedOrgAccessError } from "@/auth/requireManagedOrg";
import { AdminRequiredError } from "@/auth/requireAdmin";
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";
import { buildLeadsCsv, csvFilename, type ExportableLead } from "@/core/leads/leadsCsv";

export const dynamic = "force-dynamic";

/**
 * The web service runs on a 512 MB instance and this builds the whole file in
 * memory. 50,000 rows is roughly 6 MB of string — comfortably inside that, and
 * well past the largest plan's monthly cap (16,000), so in practice no customer
 * meets this bound. It exists so that a pathological account cannot take the
 * service down for everyone else with one click.
 */
const MAX_ROWS = 50_000;

export async function GET(req: NextRequest) {
  let orgId: string;
  try {
    ({ orgId } = await requireManagedOrg(req.nextUrl.searchParams.get("orgId")));
  } catch (err) {
    if (err instanceof AdminRequiredError) {
      return NextResponse.json({ error: "Only admins can export leads." }, { status: 403 });
    }
    if (err instanceof ManagedOrgAccessError) {
      return NextResponse.json({ error: "You don't manage this business." }, { status: 403 });
    }
    throw err; // includes Next's redirect for an unauthenticated caller
  }

  const [org, leads] = await Promise.all([
    db.organization.findUnique({ where: { id: orgId }, select: { name: true } }),
    db.lead.findMany({
      where:   { orgId },
      orderBy: { createdAt: "desc" },
      take:    MAX_ROWS,
      select: {
        createdAt: true, name: true, phone: true, email: true,
        status: true, score: true, reachabilityStatus: true,
        firstResponseAt: true, qualifiedAt: true,
        source:     { select: { name: true, type: true } },
        assignedTo: { select: { name: true, email: true } },
      },
    }),
  ]);

  const body = buildLeadsCsv(leads as ExportableLead[]);
  logger.info({ orgId, rows: leads.length }, "leads export");

  return new NextResponse(body, {
    headers: {
      "Content-Type":        "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${csvFilename(org?.name ?? "leads")}"`,
      // A file of somebody's customer list must never sit in a shared cache.
      "Cache-Control":       "no-store, private",
    },
  });
}
