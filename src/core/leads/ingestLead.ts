import { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES } from "@/queue/jobs";
import type { NormalizedLead } from "@/sources/LeadSource";
import { logger } from "@/lib/logger";

export interface IngestResult {
  leadId: string;
  duplicate: boolean;
}

/**
 * The reliability spine.
 *
 * Flow:
 *   1. Dedup check   — return early if (orgId, providerLeadId) already exists
 *   2. DB transaction — insert Lead + write INGESTED Event atomically
 *   3. Enqueue job   — boss.send("handle-new-lead")
 *   4. Write JOB_QUEUED Event
 *   5. Return
 *
 * Nothing slow (LLM, SMS, email) happens here.
 * The UNIQUE(orgId, providerLeadId) constraint is the real race-condition guard;
 * the pre-check is an optimisation that avoids a round-trip in the happy path.
 */
/**
 * Make sure a lead that already exists actually has a job behind it.
 *
 * The gap this closes: the Lead row and its INGESTED event commit in one
 * transaction, and the job is enqueued AFTER that. If boss.send throws — pg-boss
 * restarting, the database briefly unavailable — the row is committed with no job.
 * The caller then 500s, the provider retries, and the retry lands on a dedup path
 * that used to return `duplicate: true` immediately. The lead stayed at INGESTED
 * for ever: captured, visible, and never answered. That is precisely the failure
 * this whole module exists to prevent.
 *
 * Enqueue only when no JOB_QUEUED event exists, so an ordinary duplicate — the
 * same person arriving twice from two sources — is still a genuine no-op and is
 * never processed twice.
 */
async function ensureQueued(leadId: string, orgId: string): Promise<void> {
  const queued = await db.event.findFirst({
    where:  { leadId, type: "JOB_QUEUED" },
    select: { id: true },
  });
  if (queued) return;

  logger.warn({ leadId }, "ingestLead: existing lead has no queued job — recovering");
  try {
    await bossReady;
    await boss.send(JOB_NAMES.HANDLE_NEW_LEAD, { leadId }, {
      retryLimit: 5, retryDelay: 30, retryBackoff: true,
    });
    await db.event.create({
      data: { orgId, leadId, type: "JOB_QUEUED", meta: { job: "handle-new-lead", recovered: true } },
    });
  } catch (err) {
    // Still visible as INGESTED-with-no-JOB_QUEUED, and the next delivery of the
    // same lead will try again. Never throw: a failed recovery must not turn a
    // duplicate into a 500 and stop the caller acknowledging the webhook.
    logger.error({ leadId, err: String(err) }, "ingestLead: could not recover a missing job");
  }
}

export async function ingestLead(lead: NormalizedLead): Promise<IngestResult> {
  // ── 1. Dedup check ─────────────────────────────────────────────────────────
  // Only meaningful when the source gave us a stable external ID.
  // Simulated leads (providerLeadId = null) always produce a new row.
  if (lead.providerLeadId) {
    const existing = await db.lead.findUnique({
      where: {
        orgId_providerLeadId: {
          orgId: lead.orgId,
          providerLeadId: lead.providerLeadId,
        },
      },
      select: { id: true },
    });
    if (existing) {
      logger.info({ leadId: existing.id }, "Duplicate lead — no-op");
      await ensureQueued(existing.id, lead.orgId);
      return { leadId: existing.id, duplicate: true };
    }
  }

  // ── 1b. Cross-source phone dedup ───────────────────────────────────────────
  // The SAME person can arrive from two sources (e.g. Facebook + 99acres) within a
  // short window, each with a different providerLeadId. Don't open a second WhatsApp
  // thread — merge into the existing recent lead. Scoped to THIS org only.
  if (lead.phone) {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recent = await db.lead.findFirst({
      where:   { orgId: lead.orgId, phone: lead.phone, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      select:  { id: true },
    });
    if (recent) {
      logger.info({ leadId: recent.id, phone: lead.phone }, "Duplicate phone within 24h — merging (no new thread)");
      await ensureQueued(recent.id, lead.orgId);
      return { leadId: recent.id, duplicate: true };
    }
  }

  // ── 2. Insert lead + INGESTED event (atomic) ───────────────────────────────
  // The UNIQUE constraint is the safety net for races; P2002 is caught below.
  let leadId: string;
  try {
    const { id } = await db.$transaction(async (tx) => {
      const row = await tx.lead.create({
        data: {
          orgId:          lead.orgId,
          sourceId:       lead.sourceId ?? null,
          providerLeadId: lead.providerLeadId ?? null,
          name:           lead.name,
          email:          lead.email,
          phone:          lead.phone,
          rawPayload:     lead.rawPayload as Prisma.InputJsonValue,
        },
        select: { id: true },
      });

      await tx.event.create({
        data: {
          orgId:  lead.orgId,
          leadId: row.id,
          type:   "INGESTED",
          meta: {
            sourceId:          lead.sourceId ?? null,
            hasProviderLeadId: !!lead.providerLeadId,
          },
        },
      });

      return row;
    });
    leadId = id;
  } catch (err) {
    // Another concurrent request beat us to the same providerLeadId.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002" &&
      lead.providerLeadId
    ) {
      const existing = await db.lead.findUnique({
        where: {
          orgId_providerLeadId: {
            orgId: lead.orgId,
            providerLeadId: lead.providerLeadId,
          },
        },
        select: { id: true },
      });
      if (existing) {
        logger.info({ leadId: existing.id }, "Duplicate lead (race) — no-op");
        return { leadId: existing.id, duplicate: true };
      }
    }
    throw err;
  }

  // ── 3. Enqueue the job ────────────────────────────────────────────────────
  // bossReady resolves after boss.start() completes (pg-boss tables exist).
  // After the first request this await is free — the promise is already settled.
  await bossReady;
  await boss.send(JOB_NAMES.HANDLE_NEW_LEAD, {
    leadId,
    // Carried through so handleNewLead knows the lead's WhatsApp session is already
    // open and must not be sent a first-contact template.
    ...(lead.originatedInbound ? { originatedInbound: true } : {}),
    // Screened as not-a-customer: keep the lead, send nothing.
    ...(lead.screenedOut ? { screenedOut: true } : {}),
  }, {
    retryLimit:   5,    // up to 5 retries after the initial attempt
    retryDelay:   30,   // base delay in seconds
    retryBackoff: true, // exponential: 30 → 60 → 120 → 240 → 480 s
  });

  // ── 4. Record that the job was queued ─────────────────────────────────────
  // If we reach here but this write fails, the lead is stuck at INGESTED — visible.
  await db.event.create({
    data: {
      orgId:  lead.orgId,
      leadId,
      type:   "JOB_QUEUED",
      meta: { job: JOB_NAMES.HANDLE_NEW_LEAD },
    },
  });

  logger.info({ leadId }, "Lead ingested and job queued");
  return { leadId, duplicate: false };
}
