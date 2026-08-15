/**
 * GET  /api/agency/clients     — list this agency's client orgs
 * POST /api/agency/clients     — create a new client org under this agency
 *
 * Both require the caller's org to have type === AGENCY.
 * Client orgs are completely isolated from each other — this endpoint only
 * creates/reads rows where agencyId matches the calling user's orgId.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/auth/currentUser";
import { getClientUsage } from "@/core/billing/usage";
import { db } from "@/db/prisma";

export const dynamic = "force-dynamic";

async function verifyAgency(session: Awaited<ReturnType<typeof getCurrentUser>>) {
  if (!session) return null;
  const org = await db.organization.findUnique({
    where:  { id: session.org.id },
    select: { type: true },
  });
  return org?.type === "AGENCY" ? session : null;
}

export async function GET() {
  const session = await getCurrentUser();
  const agency  = await verifyAgency(session);
  if (!agency) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const clients = await db.organization.findMany({
    where:   { agencyId: agency.org.id },
    select:  {
      id: true, name: true, language: true, createdAt: true,
      _count: { select: { leads: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  return NextResponse.json(clients);
}

const createSchema = z.object({
  name:     z.string().min(1).max(100),
  language: z.enum(["EN", "HI", "HINGLISH"]).default("HINGLISH"),
});

export async function POST(req: NextRequest) {
  const session = await getCurrentUser();
  const agency  = await verifyAgency(session);
  if (!agency) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = createSchema.safeParse(await req.json());
  if (!body.success) {
    return NextResponse.json({ error: body.error.flatten() }, { status: 400 });
  }

  // Client slots are the agency pricing unit — enforce the plan's allowance
  // server-side, not just in the UI. Without this an agency on a 10-client plan
  // could POST its way to unlimited clients, all sharing one pooled lead cap.
  const clients = await getClientUsage(agency.org.id);
  if (!clients.enabled) {
    return NextResponse.json(
      { error: "Your plan doesn't include agency mode. Upgrade to the Agency plan to manage client businesses." },
      { status: 403 },
    );
  }
  if (clients.full) {
    return NextResponse.json(
      { error: `You've used all ${clients.cap} client slots on your plan. Contact sales to add more.` },
      { status: 403 },
    );
  }

  const client = await db.organization.create({
    data: {
      name:     body.data.name,
      language: body.data.language,
      type:     "CLIENT",
      agencyId: agency.org.id,
    },
    select: { id: true, name: true, language: true, ingestKey: true },
  });

  return NextResponse.json(client, { status: 201 });
}
