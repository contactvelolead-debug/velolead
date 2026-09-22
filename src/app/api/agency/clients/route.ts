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
import { QUOTA_LOCK_NAMESPACE, orgQuotaLockKey } from "@/queue/withCronLock";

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

  // A client slot is what the agency pays for. Only an admin may use one.
  if (agency.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Only an admin can add a client business." }, { status: 403 });
  }

  const body = createSchema.safeParse(await req.json());
  if (!body.success) {
    return NextResponse.json({ error: body.error.flatten() }, { status: 400 });
  }

  // Client slots are the agency pricing unit — enforce the plan's allowance
  // server-side, not just in the UI. Without this an agency on a 10-client plan
  // could POST its way to unlimited clients, all sharing one pooled lead cap.
  // Counted, then inserted — two requests can interleave and both pass. Serialise
  // per agency so the count that decides is the one nothing else can change under
  // it. A slot is ₹2,800/month at the entry tier, so one given away is not cosmetic.
  // The ALLOWANCE comes from the plan and cannot change in the next few
  // milliseconds, so it is resolved BEFORE the lock. Only the count has to happen
  // inside it. Keeping getClientUsage in there meant several queries on a second
  // pooled connection, which blew the 5s interactive-transaction limit and made
  // every request a 500 once the database is a region away.
  const quota = await getClientUsage(agency.org.id);
  if (!quota.enabled) {
    return NextResponse.json(
      { error: "Your plan doesn't include agency mode. Upgrade to the Agency plan to manage client businesses." },
      { status: 403 },
    );
  }

  const created = await db.$transaction(async (tx) => {
  // $executeRaw, NOT $queryRaw: pg_advisory_xact_lock returns void, and Prisma
  // cannot deserialise a void column — it throws "Failed to deserialize column of
  // type 'void'", which turned every call here into a 500.
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(${QUOTA_LOCK_NAMESPACE}::int, ${orgQuotaLockKey(agency.org.id)}::int)
  `;

  // Counted on THIS connection, inside the lock: the number that decides is one
  // nothing else can change under it.
  const used = await tx.organization.count({ where: { agencyId: agency.org.id } });
  if (used >= quota.cap) {
    return { __refusal: `You've used all ${quota.cap} client slots on your plan. Contact sales to add more.`, status: 403 } as never;
  }

  const client = await tx.organization.create({
    data: {
      name:     body.data.name,
      language: body.data.language,
      type:     "CLIENT",
      agencyId: agency.org.id,
    },
    select: { id: true, name: true, language: true, ingestKey: true },
  });

  return client;
  }, { timeout: 15_000, maxWait: 10_000 });

  if ("__refusal" in (created as Record<string, unknown>)) {
    const r = created as unknown as { __refusal: string; status: number };
    return NextResponse.json({ error: r.__refusal }, { status: r.status });
  }

  return NextResponse.json(created, { status: 201 });
}
