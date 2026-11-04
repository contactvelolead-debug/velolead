/**
 * Polls the IndiaMART Lead Manager API for all active INDIAMART LeadSources
 * and feeds every new lead into the standard ingestLead pipeline.
 *
 * Called by the worker on a pg-boss schedule (every 30 minutes).
 * The last poll timestamp is stored in LeadSource.config.lastPolledAt so restarts
 * never re-ingest already-processed leads (the providerLeadId dedup is the real guard).
 */
import { db } from "@/db/prisma";
import { ingestLead } from "@/core/leads/ingestLead";
import { fetchIndiaMartLeads, imPollWindow, ImKeyRejectedError, normalizeImLead } from "./indiaMartSource";
import { logger } from "@/lib/logger";
import { reportError } from "@/lib/reportError";

interface ImConfig {
  apiKey?:       string;
  lastPolledAt?: string; // ISO string; first run defaults to 24 h ago
  lookbackHours?: number; // default 1 — overlap window to catch delayed deliveries
  needsReconnect?: boolean; // the key was rejected; /sources shows "Reconnect needed"
}

async function pollOne(sourceId: string): Promise<void> {
  const source = await db.leadSource.findUnique({
    where:  { id: sourceId },
    select: { id: true, orgId: true, config: true },
  });
  if (!source) return;

  const config = (source.config ?? {}) as ImConfig;

  if (!config.apiKey) {
    logger.error({ sourceId }, "pollIndiaMart: apiKey not in LeadSource.config — skip");
    return;
  }

  const now     = new Date();
  const overlap = (config.lookbackHours ?? 1) * 60 * 60 * 1000; // default 1 h overlap

  // lastPolledAt is free-form JSON config, so it can be malformed (hand-edited,
  // or written by an older build). new Date("garbage") yields Invalid Date, whose
  // getTime() is NaN — that would silently poll IndiaMART with a NaN timestamp
  // and return nothing, forever, with no error to notice. Fall back to the
  // first-run window instead.
  const lastPolled = config.lastPolledAt ? new Date(config.lastPolledAt) : null;
  const lastPolledValid = lastPolled && !Number.isNaN(lastPolled.getTime()) ? lastPolled : null;
  if (config.lastPolledAt && !lastPolledValid) {
    logger.warn({ sourceId, lastPolledAt: config.lastPolledAt }, "pollIndiaMart: unparseable lastPolledAt — using 24h window");
  }

  const { from, to } = imPollWindow(
    lastPolledValid
      ? new Date(lastPolledValid.getTime() - overlap)
      : new Date(now.getTime() - 24 * 60 * 60 * 1000), // first run: last 24 h
    now,
  );

  logger.info({ sourceId, from, to }, "IndiaMART poll starting");

  let leads;
  try {
    leads = await fetchIndiaMartLeads(config.apiKey, from, to);
  } catch (err) {
    logger.error({ sourceId, err: String(err) }, "IndiaMART API fetch failed");
    // An expired key looks exactly like a quiet week unless the owner is told.
    if (err instanceof ImKeyRejectedError && !config.needsReconnect) {
      await db.leadSource.update({
        where: { id: sourceId },
        data:  { config: { ...config, needsReconnect: true } },
      });
      reportError(err, {
        job: "poll-indiamart", sourceId, orgId: source.orgId,
        impact: "IndiaMART leads for this org stop arriving until the owner pastes a new Pull API key.",
      });
    }
    throw err; // pg-boss will retry the job
  }

  let ingested = 0;
  for (const raw of leads) {
    const normalised = normalizeImLead(raw, source.orgId, source.id);
    const result     = await ingestLead(normalised);
    if (!result.duplicate) ingested++;
  }

  // Persist the poll timestamp so the next run picks up from here
  const { needsReconnect: _resolved, ...rest } = config;
  await db.leadSource.update({
    where: { id: sourceId },
    data:  { config: { ...rest, lastPolledAt: to.toISOString() } },
  });

  logger.info({ sourceId, total: leads.length, ingested }, "IndiaMART poll complete");
}

/** Entry point called by the worker job. Polls ALL active INDIAMART sources. */
export async function pollAllIndiaMart(): Promise<void> {
  const sources = await db.leadSource.findMany({
    where:  { type: "INDIAMART", isActive: true },
    select: { id: true },
  });

  if (sources.length === 0) {
    logger.info({}, "pollAllIndiaMart: no active INDIAMART sources");
    return;
  }

  // allSettled so one broken source cannot stop the others — but the rejections
  // must be READ. Discarding them meant a source that failed every cycle looked
  // exactly like one with no new leads, and could stay broken for days unnoticed.
  // The cursor is only advanced after a successful fetch, so the next run
  // re-covers the same window; what was missing was any way to know.
  const results = await Promise.allSettled(sources.map((s) => pollOne(s.id)));
  const failed = results
    .map((r, i) => (r.status === "rejected" ? { sourceId: sources[i].id, reason: String(r.reason) } : null))
    .filter(Boolean);

  if (failed.length) {
    logger.error({ failed, total: sources.length }, "pollAllIndiaMart: some sources failed this cycle");
  }
}
