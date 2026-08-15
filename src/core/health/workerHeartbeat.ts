/**
 * Worker liveness heartbeat — the safety net against a silently dead worker.
 *
 * If the background worker process dies, inbound leads pile up at INGESTED /
 * JOB_QUEUED forever with NO alert (the worst failure mode). The worker writes a
 * timestamp here on a short interval; the /api/health/worker endpoint reads it so
 * an external uptime monitor can detect staleness and page someone.
 *
 * Single fixed-id row: with multiple workers they share it, so lastBeatAt reflects
 * the most recent beat across ALL workers — it only goes stale when NONE are alive.
 */
import { db } from "@/db/prisma";

export const HEARTBEAT_ID = "worker";

// How often the worker writes a beat.
export const HEARTBEAT_INTERVAL_MS = 30_000;

// Considered dead if no beat within 3 intervals — tolerates a couple of missed
// writes (transient DB blip) without false alarms, while still catching a real
// death within ~90s.
export const HEARTBEAT_STALE_MS = HEARTBEAT_INTERVAL_MS * 3;

/** Called by the worker on its interval. Upserts the single liveness row. */
export async function writeHeartbeat(): Promise<void> {
  const now = new Date();
  await db.workerHeartbeat.upsert({
    where:  { id: HEARTBEAT_ID },
    create: { id: HEARTBEAT_ID, lastBeatAt: now, startedAt: now, pid: process.pid },
    update: { lastBeatAt: now, pid: process.pid },
  });
}

export interface WorkerLiveness {
  healthy:      boolean;
  lastBeatAt:   string | null;
  ageMs:        number | null;
  staleAfterMs: number;
  pid:          number | null;
}

/** Read worker liveness from the heartbeat row. Healthy = a beat within HEARTBEAT_STALE_MS. */
export async function readWorkerLiveness(): Promise<WorkerLiveness> {
  const row = await db.workerHeartbeat.findUnique({
    where:  { id: HEARTBEAT_ID },
    select: { lastBeatAt: true, pid: true },
  });

  if (!row) {
    // No row ever written → worker has never started (or migration not applied).
    return { healthy: false, lastBeatAt: null, ageMs: null, staleAfterMs: HEARTBEAT_STALE_MS, pid: null };
  }

  const ageMs = Date.now() - row.lastBeatAt.getTime();
  return {
    healthy:      ageMs <= HEARTBEAT_STALE_MS,
    lastBeatAt:   row.lastBeatAt.toISOString(),
    ageMs,
    staleAfterMs: HEARTBEAT_STALE_MS,
    pid:          row.pid ?? null,
  };
}
