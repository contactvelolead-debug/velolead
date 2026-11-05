/**
 * Make sure a lead that already exists actually has a job behind it.
 *
 * The gap this closes: the Lead row and its INGESTED event commit in one
 * transaction, and the job is enqueued AFTER that. If boss.send throws — pg-boss
 * restarting, the database briefly unavailable — the row is committed with no
 * job. The caller then 500s, the provider retries, and the retry lands on a dedup
 * path that used to return `duplicate: true` immediately. The lead stayed at
 * INGESTED for ever: captured, visible, and never answered. That is precisely the
 * failure the ingest spine exists to prevent.
 *
 * Enqueue only when no JOB_QUEUED event exists, so an ordinary duplicate — the
 * same person arriving twice from two sources — is still a genuine no-op and is
 * never processed twice.
 *
 * ── Why this is its own module ───────────────────────────────────────────────
 * It lives apart from ingestLead.ts, and takes its database and queue as
 * INJECTED deps, so a test can drive this exact function without importing
 * @/queue/boss — which calls boss.start() at module load, opens a connection
 * pool, and holds the event loop open. tests/ingestRecovery.test.ts previously
 * re-declared the rule as a one-line local helper, so it could not fail however
 * this behaved; the point of the split is that the test now runs the real thing
 * and still costs milliseconds.
 */
import { JOB_NAMES } from "@/queue/jobs";
import { logger } from "@/lib/logger";

export interface EnsureQueuedDeps {
  events: {
    findFirst(args: unknown): Promise<{ id: string } | null>;
    create(args: unknown): Promise<unknown>;
  };
  /** Enqueue a job. Mirrors boss.send(name, data, options). */
  send:  (name: string, data: unknown, opts: unknown) => Promise<string | null>;
  /** Resolves once the queue is ready to accept sends (boss.start()). */
  ready: PromiseLike<void>;
}

export async function ensureQueued(
  leadId: string,
  orgId: string,
  deps: EnsureQueuedDeps,
): Promise<void> {
  const queued = await deps.events.findFirst({
    where:  { leadId, type: "JOB_QUEUED" },
    select: { id: true },
  });
  if (queued) return;

  logger.warn({ leadId }, "ingestLead: existing lead has no queued job — recovering");
  try {
    await deps.ready;
    await deps.send(JOB_NAMES.HANDLE_NEW_LEAD, { leadId }, {
      retryLimit: 5, retryDelay: 30, retryBackoff: true,
    });
    await deps.events.create({
      data: { orgId, leadId, type: "JOB_QUEUED", meta: { job: "handle-new-lead", recovered: true } },
    });
  } catch (err) {
    // Rethrown so the caller answers 500 and the provider redelivers. Swallowing it
    // answered 200, so the provider never retried and the lead was never messaged.
    logger.error({ leadId, err: String(err) }, "ingestLead: could not recover a missing job");
    await deps.events.create({
      data: { orgId, leadId, type: "FAILED", meta: { reason: "enqueue_failed", error: String(err).slice(0, 500) } },
    }).catch(() => undefined); // the throw below is what matters
    throw err;
  }
}
