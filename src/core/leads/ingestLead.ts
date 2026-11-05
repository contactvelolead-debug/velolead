import { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES } from "@/queue/jobs";
import type { NormalizedLead } from "@/sources/LeadSource";
import { logger } from "@/lib/logger";
import { ensureQueued, type EnsureQueuedDeps } from "@/core/leads/ensureQueued";
import { extractEnquiry, mergeEnquiry } from "@/core/leads/rankLeads";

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
 * The real database + queue behind ensureQueued. Kept here (not in
 * ensureQueued.ts) so that module stays importable by a test without pulling in
 * pg-boss, which calls boss.start() at module load.
 */
const ensureQueuedDeps = (): EnsureQueuedDeps => ({
  events: {
    findFirst: (args) => db.event.findFirst(args as never) as Promise<{ id: string } | null>,
    create:    (args) => db.event.create(args as never),
  },
  send:  (name, data, opts) => boss.send(name, data as never, opts as never),
  ready: bossReady,
});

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
      await ensureQueued(existing.id, lead.orgId, ensureQueuedDeps());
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
      select:  { id: true, rawPayload: true },
    });
    if (recent) {
      logger.info({ leadId: recent.id, phone: lead.phone }, "Duplicate phone within 24h — merging (no new thread)");
      // Keep what they asked this time. A WhatsApp message is stored by saveReply instead.
      const later  = lead.originatedInbound ? null : extractEnquiry(lead.rawPayload);
      const merged = later ? mergeEnquiry(recent.rawPayload, later) : null;
      if (merged) {
        await db.lead.update({
          where: { id: recent.id },
          data:  { rawPayload: merged as Prisma.InputJsonValue },
        });
      }
      await ensureQueued(recent.id, lead.orgId, ensureQueuedDeps());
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
  try {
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
  } catch (err) {
    // A provider redelivers and ensureQueued recovers it, but a website visitor who
    // leaves does not. Either way the saved lead must say it has no job behind it.
    await db.event.create({
      data: { orgId: lead.orgId, leadId, type: "FAILED", meta: { reason: "enqueue_failed", error: String(err).slice(0, 500) } },
    }).catch(() => undefined); // the throw below is what matters
    throw err;
  }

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
