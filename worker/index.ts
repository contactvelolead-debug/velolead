/**
 * Velolead background worker — runs as a SEPARATE process from Next.js.
 *
 *   npm run worker
 *
 * Uses its own pg-boss instance. pg-boss coordinates with the Next.js app
 * through the shared Postgres DB — they never conflict.
 */
import PgBoss from "pg-boss";
import { env } from "@/lib/env";
import { JOB_NAMES } from "@/queue/jobs";
import type {
  HandleNewLeadPayload,
  FetchMetaLeadPayload,
  QualifyLeadPayload,
  AlertOwnerPayload,
  ProcessOwnerCmdPayload,
  NudgeOwnerPayload,
  SendFollowUpPayload,
  ScreenInboundPayload,
  SendAppointmentReminderPayload,
  TakeoverNoticePayload,
  HandBackCheckPayload,
  SyncMetaTemplatesPayload,
} from "@/queue/jobs";
import { screenInbound }          from "@/core/pipeline/screenInbound";
import { handleNewLead }        from "@/core/pipeline/handleNewLead";
import { qualifyLead }          from "@/core/pipeline/qualifyLead";
import { processOwnerCommand }  from "@/core/pipeline/processOwnerCommand";
import { nudgeOwner }           from "@/core/pipeline/nudgeOwner";
import { alertSalesperson }     from "@/core/pipeline/alertSalesperson";
import { fetchLeadFromGraph, GraphTokenError } from "@/sources/meta/fetchLeadFromGraph";
import { ingestLead }           from "@/core/leads/ingestLead";
import { pollAllIndiaMart }     from "@/sources/indiamart/pollIndiaMart";
import { sendFollowUp }         from "@/core/pipeline/sendFollowUp";
import { sendTakeoverNotice, handBackCheck } from "@/core/pipeline/handBack";
import { sendWarmDigestToAllOrgs } from "@/core/pipeline/sendWarmDigest";
import { sendAppointmentReminder } from "@/core/pipeline/sendAppointmentReminder";
import { sendDailyAgendaToAllOrgs } from "@/core/pipeline/sendDailyAgenda";
import { pruneOldEvents, pruneRateLimits } from "@/core/maintenance/pruneEvents";
import { runSubscriptionReconciliation } from "@/core/billing/reconcileSubscriptions";
import { pollManagedMetaTemplates, syncMetaTemplates } from "@/core/org/metaTemplateSync";
import { withCronLock, CRON_LOCK } from "@/queue/withCronLock";
import { writeHeartbeat, HEARTBEAT_INTERVAL_MS } from "@/core/health/workerHeartbeat";
import { reportError }          from "@/lib/reportError";
import type { ResumePausedLeadsPayload } from "@/queue/jobs";
import { resumePausedLeads } from "@/core/billing/resumePausedLeads";
import { initSentry, flushSentry } from "@/lib/sentry";
import { logger }               from "@/lib/logger";

// Concurrency for lead-processing jobs — overlaps external-API latency (Graph/
// Claude/WhatsApp HTTP) instead of backing up the queue. Configurable via
// WORKER_TEAM_SIZE (default 15). Because the work is I/O-bound, this can be high.
const LEAD_JOB_OPTS = {
  teamSize:        env.WORKER_TEAM_SIZE,
  teamConcurrency: env.WORKER_TEAM_SIZE,
};

// ── Horizontal scaling ──────────────────────────────────────────────────────
// Running a SECOND identical worker process is safe with NO code changes:
//   • Jobs: pg-boss fetches with FOR UPDATE SKIP LOCKED, so each job row is
//     processed by exactly one worker — no duplicate processing.
//   • boss.schedule() is an idempotent upsert keyed by job name — calling it on
//     every worker startup just re-asserts the same schedule.
//   • Cron firing: pg-boss debounces the schedule check and sends due jobs with a
//     singletonKey, so only one job row is created per tick. We ALSO wrap each
//     cron body in a Postgres advisory lock (see withCronLock) as an explicit,
//     version-independent single-fire guarantee across instances.
// To scale out, start more `npm run worker` processes pointed at the same DB.

async function main() {
  // Initialise error monitoring first so any startup failure is captured and
  // tagged process=worker. No-op when SENTRY_DSN is unset (console-only).
  initSentry("worker");

  // Retention keeps the hot `job` table small at scale (audit: ~6 jobs/lead).
  const boss = new PgBoss({
    connectionString:            env.DATABASE_URL,
    archiveCompletedAfterSeconds: 3600, // 1 hour
    deleteAfterDays:              2,
  });
  boss.on("error", (err) => logger.error({ err: String(err) }, "pg-boss error"));

  await boss.start();
  logger.info({}, "Worker started");

  // ── Liveness heartbeat ──────────────────────────────────────────────────────
  // Write a timestamp on a short interval so an external uptime monitor (polling
  // /api/health/worker) can detect a dead worker — otherwise leads silently pile
  // up at INGESTED/JOB_QUEUED with no alert. Best-effort: a failed write is logged
  // but never crashes the worker. unref() so the timer alone can't keep a
  // pg-boss-dead process artificially alive (we want it to exit and be restarted).
  await writeHeartbeat().catch((err) => logger.error({ err: String(err) }, "initial heartbeat write failed"));
  const heartbeat = setInterval(() => {
    void writeHeartbeat().catch((err) => logger.error({ err: String(err) }, "heartbeat write failed"));
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref?.();

  // ── handle-new-lead ───────────────────────────────────────────────────────
  await boss.work<HandleNewLeadPayload>(JOB_NAMES.HANDLE_NEW_LEAD, LEAD_JOB_OPTS, async (job) => {
    const { leadId } = job.data;
    logger.info({ jobId: job.id, leadId }, "→ handle-new-lead");
    try {
      // job.data, NOT { leadId }. The payload also carries screenedOut,
      // originatedInbound and templateWaitAttempt, and rebuilding it from one
      // destructured field dropped all three silently — they are optional, so
      // TypeScript had nothing to complain about.
      //
      // templateWaitAttempt is the damaging one: handleNewLead re-enqueues with
      // attempt+1 while an org's templates are still pending, and reads the
      // count back to give up eventually. Arriving as undefined every time, the
      // counter reset to 1 on every pass — a lead in a template-pending org
      // re-queued itself for ever. screenedOut losing its way meant a message
      // already judged not-an-enquiry got the full paid outreach anyway.
      await handleNewLead(job.data);
      logger.info({ jobId: job.id, leadId }, "✓ handle-new-lead complete");
    } catch (err) {
      reportError(err, { job: "handle-new-lead", jobId: job.id, leadId });
      throw err; // pg-boss retries
    }
  });

  // ── fetch-meta-lead ───────────────────────────────────────────────────────
  // Triggered by POST /api/webhooks/meta after signature verification.
  // Fetches full field_data from the Graph API, then funnels into ingestLead
  // which enqueues handle-new-lead — reusing the identical pipeline.
  await boss.work<FetchMetaLeadPayload>(JOB_NAMES.FETCH_META_LEAD, LEAD_JOB_OPTS, async (job) => {
    const { leadgenId, pageId, formId } = job.data;
    logger.info({ jobId: job.id, leadgenId, pageId }, "→ fetch-meta-lead");
    try {
      const normalised = await fetchLeadFromGraph({ leadgenId, pageId, formId });
      const result     = await ingestLead(normalised);
      logger.info({ jobId: job.id, leadgenId, ...result }, "✓ fetch-meta-lead complete");
    } catch (err) {
      if (err instanceof GraphTokenError) {
        // Token expired/revoked — LeadSource is already marked needs_reconnect.
        // Retrying cannot help: the token will still be invalid, so we complete
        // the job rather than burn the retry budget.
        //
        // But this lead is now GONE — it was never fetched, so no Lead row and
        // no Event exists, and reconnecting later does not re-fetch it. A
        // warning in a log nobody reads is not good enough for the one rule that
        // matters, so escalate to Sentry: the owner needs to reconnect NOW, and
        // somebody has to know these leads were lost.
        reportError(err, {
          job: "fetch-meta-lead",
          jobId: job.id,
          leadgenId,
          pageId,
          alert: "lead-lost-token-expired",
          impact: "This Meta lead was never fetched and cannot be recovered by retrying — the page must be reconnected.",
        });
        logger.error(
          { jobId: job.id, leadgenId, pageId },
          "✗ fetch-meta-lead: token invalid — LEAD LOST, page must be reconnected",
        );
        return;
      }
      reportError(err, { job: "fetch-meta-lead", jobId: job.id, leadgenId });
      throw err;
    }
  });

  // ── qualify-lead ──────────────────────────────────────────────────────────
  await boss.work<QualifyLeadPayload>(JOB_NAMES.QUALIFY_LEAD, LEAD_JOB_OPTS, async (job) => {
    const { leadId } = job.data;
    logger.info({ jobId: job.id, leadId }, "→ qualify-lead");
    try {
      await qualifyLead({ leadId });
      logger.info({ jobId: job.id, leadId }, "✓ qualify-lead complete");
    } catch (err) {
      reportError(err, { job: "qualify-lead", jobId: job.id, leadId });
      throw err;
    }
  });

  // ── process-owner-cmd ─────────────────────────────────────────────────────
  // Owner replies to a WA hot-lead alert. Parses the command grammar, updates
  // status or relays the message to the lead, sends a WA ack to the owner.
  // leadId may be null when the command could not be tied to a lead — the handler
  // then replies with guidance rather than guessing at the wrong lead.
  // LEAD_JOB_OPTS matters here: without it pg-boss defaults to concurrency 1, so
  // owner commands across EVERY tenant queue behind one another. One slow relay
  // (a WhatsApp send to a lead) would delay every other owner's "won"/"called"
  // ack — and the owner-facing latency is the whole product promise.
  await boss.work<ProcessOwnerCmdPayload>(JOB_NAMES.PROCESS_OWNER_CMD, LEAD_JOB_OPTS, async (job) => {
    const { leadId, command } = job.data;
    logger.info({ jobId: job.id, leadId, command }, "→ process-owner-cmd");
    try {
      await processOwnerCommand(job.data);
      logger.info({ jobId: job.id, leadId }, "✓ process-owner-cmd complete");
    } catch (err) {
      reportError(err, { job: "process-owner-cmd", jobId: job.id, leadId });
      throw err;
    }
  });

  // ── alert-owner ───────────────────────────────────────────────────────────
  // Retry lane for a HOT-lead owner alert whose direct call failed inside
  // qualifyLead (WhatsApp blip, email provider rejection). Idempotent: it
  // no-ops if an ALERTED event already exists, so retries can never double-ping.
  await boss.work<AlertOwnerPayload>(JOB_NAMES.ALERT_OWNER, LEAD_JOB_OPTS, async (job) => {
    const { leadId } = job.data;
    logger.info({ jobId: job.id, leadId }, "→ alert-owner (retry lane)");
    try {
      await alertSalesperson({ leadId });
      logger.info({ jobId: job.id, leadId }, "✓ alert-owner complete");
    } catch (err) {
      reportError(err, { job: "alert-owner", jobId: job.id, leadId });
      throw err;
    }
  });

  // ── nudge-owner ───────────────────────────────────────────────────────────
  // Re-pings the owner about a HOT lead every 30 min until they handle it (mark it
  // called/won/lost) or the max attempts are hit — so a hot lead is never missed.
  await boss.work<NudgeOwnerPayload>(JOB_NAMES.NUDGE_OWNER, LEAD_JOB_OPTS, async (job) => {
    const { leadId, attempt } = job.data;
    logger.info({ jobId: job.id, leadId, attempt }, "→ nudge-owner");
    try {
      await nudgeOwner({ leadId, attempt });
      logger.info({ jobId: job.id, leadId }, "✓ nudge-owner complete");
    } catch (err) {
      reportError(err, { job: "nudge-owner", jobId: job.id, leadId });
      throw err;
    }
  });

  // ── send-follow-up ────────────────────────────────────────────────────────
  // Fires at the time set by startAfter when the step was created.
  // Idempotent: sets sentAt atomically before sending — safe to retry.
  await boss.work<SendFollowUpPayload>(JOB_NAMES.SEND_FOLLOW_UP, LEAD_JOB_OPTS, async (job) => {
    const { followUpStepId } = job.data;
    logger.info({ jobId: job.id, followUpStepId }, "→ send-follow-up");
    try {
      await sendFollowUp({ followUpStepId });
      logger.info({ jobId: job.id, followUpStepId }, "✓ send-follow-up complete");
    } catch (err) {
      reportError(err, { job: "send-follow-up", jobId: job.id, followUpStepId });
      throw err;
    }
  });

  // ── takeover-notice ───────────────────────────────────────────────────────
  // The owner replied to a lead from their phone: tell them on WhatsApp the AI
  // paused for that lead and that "ai on" hands it back. Best-effort inside.
  await boss.work<TakeoverNoticePayload>(JOB_NAMES.TAKEOVER_NOTICE, LEAD_JOB_OPTS, async (job) => {
    const { leadId } = job.data;
    logger.info({ jobId: job.id, leadId }, "→ takeover-notice");
    try {
      await sendTakeoverNotice({ leadId });
    } catch (err) {
      reportError(err, { job: "takeover-notice", jobId: job.id, leadId });
      throw err;
    }
  });

  // ── hand-back-check ───────────────────────────────────────────────────────
  // Safety net for a human takeover: the customer has waited the org's
  // handBackMinutes with no reply from the owner → the AI takes it back.
  // Idempotent: re-reads the lead and does nothing once it is resumed.
  await boss.work<HandBackCheckPayload>(JOB_NAMES.HAND_BACK_CHECK, LEAD_JOB_OPTS, async (job) => {
    const { leadId } = job.data;
    logger.info({ jobId: job.id, leadId }, "→ hand-back-check");
    try {
      await handBackCheck({ leadId });
    } catch (err) {
      reportError(err, { job: "hand-back-check", jobId: job.id, leadId });
      throw err;
    }
  });

  // ── poll-indiamart ────────────────────────────────────────────────────────
  // Runs on a durable cron schedule (survives worker restarts).
  // boss.schedule() is idempotent — safe to call on every startup.
  await boss.schedule(JOB_NAMES.POLL_INDIAMART, "*/30 * * * *"); // every 30 minutes

  await boss.work(JOB_NAMES.POLL_INDIAMART, async (job) => {
    logger.info({ jobId: job.id }, "→ poll-indiamart");
    try {
      // Advisory lock → at most one worker instance runs the poll per tick.
      await withCronLock(CRON_LOCK.POLL_INDIAMART, "poll-indiamart", () => pollAllIndiaMart());
      logger.info({ jobId: job.id }, "✓ poll-indiamart complete");
    } catch (err) {
      reportError(err, { job: "poll-indiamart", jobId: job.id });
      throw err;
    }
  });

  // ── prune-events ──────────────────────────────────────────────────────────
  // Daily maintenance: delete Event rows past the retention window so the table
  // stays bounded (~8 events/lead). Lead rows are never pruned.
  await boss.schedule(JOB_NAMES.PRUNE_EVENTS, "0 3 * * *"); // 03:00 UTC daily

  await boss.work(JOB_NAMES.PRUNE_EVENTS, async (job) => {
    logger.info({ jobId: job.id }, "→ prune-events");
    try {
      // Advisory lock → at most one worker instance runs the prune per tick.
      await withCronLock(CRON_LOCK.PRUNE_EVENTS, "prune-events", async () => {
        await pruneOldEvents();
        await pruneRateLimits(); // piggyback: clean up expired rate-limit windows
      });
      logger.info({ jobId: job.id }, "✓ prune-events complete");
    } catch (err) {
      reportError(err, { job: "prune-events", jobId: job.id });
      throw err;
    }
  });

  // ── screen-inbound ────────────────────────────────────────────────────────
  // An unknown number messaged a customer's business line. Decide whether they
  // are plausibly a customer BEFORE the pipeline auto-replies — a sales template
  // sent to a relative or a wrong number drives blocks, and a sustained block
  // rate degrades the number's WhatsApp quality rating and can suspend it.
  await boss.work<ScreenInboundPayload>(JOB_NAMES.SCREEN_INBOUND, LEAD_JOB_OPTS, async (job) => {
    const { orgId } = job.data;
    logger.info({ jobId: job.id, orgId }, "→ screen-inbound");
    try {
      await screenInbound(job.data);
      logger.info({ jobId: job.id, orgId }, "✓ screen-inbound complete");
    } catch (err) {
      reportError(err, { job: "screen-inbound", jobId: job.id, orgId });
      throw err; // pg-boss retries — the message is in the payload, nothing is lost
    }
  });

  // ── send-warm-digest ──────────────────────────────────────────────────────
  // Daily: one summary per org of leads that REPLIED but scored WARM. HOT leads
  // interrupt the owner immediately (alertSalesperson); without this, a WARM-only
  // day produced no signal at all and the product looked dead. 12:30 UTC = 18:00
  // IST — end of the Indian working day, while a callback is still realistic.
  await boss.schedule(JOB_NAMES.SEND_WARM_DIGEST, "30 12 * * *");

  await boss.work(JOB_NAMES.SEND_WARM_DIGEST, async (job) => {
    logger.info({ jobId: job.id }, "→ send-warm-digest");
    try {
      // Advisory lock → at most one worker instance runs the sweep per tick.
      await withCronLock(CRON_LOCK.WARM_DIGEST, "send-warm-digest", () => sendWarmDigestToAllOrgs());
      logger.info({ jobId: job.id }, "✓ send-warm-digest complete");
    } catch (err) {
      reportError(err, { job: "send-warm-digest", jobId: job.id });
      throw err;
    }
  });

  // ── send-appointment-reminder ─────────────────────────────────────────────
  // Phase 1 "deal locking": -24h / -2h before a booked slot. Scheduled with
  // startAfter at confirm time (same pattern as send-follow-up), NOT a cron.
  // Ships dormant when the reminder template is unapproved — it logs the skip and
  // returns cleanly, so a booking is never blocked on Meta's approval queue.
  await boss.work<SendAppointmentReminderPayload>(
    JOB_NAMES.SEND_APPOINTMENT_REMINDER,
    LEAD_JOB_OPTS,
    async (job) => {
      const { appointmentId, kind } = job.data;
      logger.info({ jobId: job.id, appointmentId, kind }, "→ send-appointment-reminder");
      try {
        await sendAppointmentReminder(job.data);
        logger.info({ jobId: job.id, appointmentId, kind }, "✓ send-appointment-reminder complete");
      } catch (err) {
        reportError(err, { job: "send-appointment-reminder", jobId: job.id, appointmentId, kind });
        throw err;
      }
    },
  );

  // ── send-daily-agenda ─────────────────────────────────────────────────────
  // Daily: the owner's booked day, plus a warning when tomorrow has hit their own
  // maxPerDay — the moment their capacity starts costing them leads. 02:30 UTC =
  // 08:00 IST, before the Indian working day starts.
  await boss.schedule(JOB_NAMES.SEND_DAILY_AGENDA, "30 2 * * *");

  await boss.work(JOB_NAMES.SEND_DAILY_AGENDA, async (job) => {
    logger.info({ jobId: job.id }, "→ send-daily-agenda");
    try {
      await withCronLock(CRON_LOCK.DAILY_AGENDA, "send-daily-agenda", () => sendDailyAgendaToAllOrgs());
      logger.info({ jobId: job.id }, "✓ send-daily-agenda complete");
    } catch (err) {
      reportError(err, { job: "send-daily-agenda", jobId: job.id });
      throw err;
    }
  });

  // ── reconcile-billing ─────────────────────────────────────────────────────
  // Read-only sweep: ask Razorpay what it is charging for and flag anything this
  // database does not recognise. The automated paths are careful — checkout
  // cancels nothing, and the cutover records a failed cancel — but a hand-made
  // subscription, or a missed alert, is money leaving a customer's account that
  // we cannot see. 03:30 UTC = 09:00 IST, so a finding lands at the start of the
  // working day rather than overnight.
  await boss.schedule(JOB_NAMES.RECONCILE_BILLING, "30 3 * * *");

  await boss.work(JOB_NAMES.RECONCILE_BILLING, async (job) => {
    logger.info({ jobId: job.id }, "→ reconcile-billing");
    try {
      await withCronLock(CRON_LOCK.RECONCILE_BILLING, "reconcile-billing", () =>
        runSubscriptionReconciliation());
      logger.info({ jobId: job.id }, "✓ reconcile-billing complete");
    } catch (err) {
      reportError(err, { job: "reconcile-billing", jobId: job.id });
      throw err;
    }
  });

  // ── Meta templates ─────────────────────────────────────────────────────────
  // Creates the templates on an org's account and records approval. The poll is
  // the fallback for a status webhook that never arrives, and it also retries a
  // template whose creation failed.
  await boss.work<SyncMetaTemplatesPayload>(JOB_NAMES.SYNC_META_TEMPLATES, async (job) => {
    const { orgId } = job.data;
    logger.info({ jobId: job.id, orgId }, "→ sync-meta-templates");
    try {
      await syncMetaTemplates(orgId);
    } catch (err) {
      reportError(err, { job: "sync-meta-templates", jobId: job.id, orgId, alert: "meta-templates-sync-failed" });
      throw err;
    }
  });

  await boss.schedule(JOB_NAMES.POLL_META_TEMPLATES, "*/15 * * * *");

  await boss.work(JOB_NAMES.POLL_META_TEMPLATES, async (job) => {
    logger.info({ jobId: job.id }, "→ poll-meta-templates");
    try {
      await withCronLock(CRON_LOCK.POLL_META_TEMPLATES, "poll-meta-templates", async () => {
        await pollManagedMetaTemplates();
      });
    } catch (err) {
      reportError(err, { job: "poll-meta-templates", jobId: job.id });
      throw err;
    }
  });

  // ── resume-paused-leads ───────────────────────────────────────────────────
  await boss.work<ResumePausedLeadsPayload>(JOB_NAMES.RESUME_PAUSED_LEADS, async (job) => {
    logger.info({ jobId: job.id, orgId: job.data.orgId }, "→ resume-paused-leads");
    try {
      await resumePausedLeads(job.data.orgId);
    } catch (err) {
      reportError(err, { job: "resume-paused-leads", jobId: job.id, orgId: job.data.orgId });
      throw err;
    }
  });

  // ── Graceful shutdown ─────────────────────────────────────────────────────
  // A deploy sends SIGTERM. Killing a job mid-send left it active until expiry, and
  // the retry then messaged the same lead twice, so let running jobs finish first.
  // Render allows 30 seconds. A hard crash can still repeat a message; a repeated
  // first message is the accepted cost, because skipping one could lose the lead.
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, "Worker stopping — letting running jobs finish");
    boss.once("stopped", () => process.exit(0));
    setTimeout(() => process.exit(0), 28_000).unref();
    boss.stop({ graceful: true, timeout: 25_000 }).catch((err) => {
      reportError(err, { scope: "worker-shutdown" });
      process.exit(1);
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT",  () => shutdown("SIGINT"));

  logger.info({}, "Workers registered — listening for jobs");
}

main().catch(async (err) => {
  // Distinct, high-priority alert: a fatal here means the worker is going down and
  // every lead would silently stall at INGESTED/JOB_QUEUED. The "worker-down" label
  // makes this filterable/alertable in Sentry separately from per-job failures.
  // (A hard SIGKILL won't reach this handler — the heartbeat + /api/health/worker
  // probe is the real safety net for that; see PRODUCTION.md.)
  reportError(err, { alert: "worker-down", fatal: true, scope: "worker-main" });
  // Give Sentry a moment to deliver the fatal event before the process dies.
  await flushSentry();
  process.exit(1);
});
