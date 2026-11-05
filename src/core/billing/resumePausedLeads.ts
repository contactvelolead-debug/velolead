/**
 * When a plan becomes active again, message the leads that were kept during the pause.
 *
 * handleNewLead stops at the billing and fair-use gates and writes an event, with the
 * lead safely stored, but nothing ever ran it again. A customer who paid had leads
 * that were never contacted and no sign that they should have been.
 *
 * Runs as a worker job because an org can have many paused leads, and the Razorpay
 * webhook must answer quickly. handleNewLead re-checks every gate, so a lead still
 * over the cap just stays paused, and a lead already messaged is skipped.
 */
import { db } from "@/db/prisma";
import { resolveBillingScope } from "@/core/billing/billingScope";
import { JOB_NAMES } from "@/queue/jobs";
import { logger } from "@/lib/logger";
import { reportError } from "@/lib/reportError";

/** Older than this, an automatic "thanks for your enquiry" reads as a mistake. */
export const RESUME_WINDOW_DAYS = 7;
const MAX_LEADS_PER_RUN = 500;

export interface ResumeDeps {
  scopeOrgIds(orgId: string): Promise<string[]>;
  findPausedLeadIds(orgIds: string[], since: Date): Promise<string[]>;
  enqueue(leadId: string): Promise<void>;
  now?(): Date;
}

function liveDeps(): ResumeDeps {
  return {
    // An agency's subscription also pays for its clients, and their leads paused too.
    scopeOrgIds: async (orgId) => (await resolveBillingScope(orgId)).scopeOrgIds,

    findPausedLeadIds: async (orgIds, since) => {
      const rows = await db.lead.findMany({
        where: {
          orgId:           { in: orgIds },
          firstResponseAt: null,
          createdAt:       { gte: since },
          events:          { some: { type: { in: ["OUTREACH_PAUSED_BILLING", "FAIR_USE_CAP_REACHED"] } } },
        },
        orderBy: { createdAt: "desc" },
        take:    MAX_LEADS_PER_RUN,
        select:  { id: true },
      });
      return rows.map((r) => r.id);
    },

    enqueue: async (leadId) => {
      const { boss, bossReady } = await import("@/queue/boss");
      await bossReady;
      await boss.send(JOB_NAMES.HANDLE_NEW_LEAD, { leadId }, {
        retryLimit: 5, retryDelay: 30, retryBackoff: true,
        // A monthly charge also lands here, so a repeat must not queue the lead twice.
        singletonKey: `resume:${leadId}`, singletonHours: 1,
      });
    },
  };
}

export async function resumePausedLeads(orgId: string, deps: ResumeDeps = liveDeps()): Promise<number> {
  const now    = deps.now?.() ?? new Date();
  const since  = new Date(now.getTime() - RESUME_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const orgIds = await deps.scopeOrgIds(orgId);
  const leads  = await deps.findPausedLeadIds(orgIds, since);

  for (const leadId of leads) await deps.enqueue(leadId);

  if (leads.length > 0) logger.info({ orgId, count: leads.length }, "Plan active — paused leads queued for first contact");
  return leads.length;
}

/**
 * Asks the worker to do it. Imported lazily because pg-boss connects on import, and
 * this module is reached by billing code that tests run without a database.
 */
export async function requestResumePausedLeads(orgId: string): Promise<void> {
  try {
    const { boss, bossReady } = await import("@/queue/boss");
    await bossReady;
    await boss.send(JOB_NAMES.RESUME_PAUSED_LEADS, { orgId }, {
      retryLimit: 3, retryDelay: 60, retryBackoff: true,
      singletonKey: orgId, singletonMinutes: 5,
    });
  } catch (err) {
    reportError(err, {
      scope: "resume-paused-leads", orgId,
      impact: "This org's plan is active, but leads paused before payment were not queued for first contact.",
    });
  }
}
