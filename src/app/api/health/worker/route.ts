/**
 * GET /api/health/worker
 *
 * Dedicated worker-liveness probe for an EXTERNAL uptime monitor.
 *
 * Returns 200 when the background worker has written a heartbeat within the
 * staleness window, and 503 when it is stale or has never started. Kept separate
 * from /api/health so a dead worker does NOT fail the web service's own health
 * check (which would needlessly restart the web tier) — point your uptime monitor
 * here to get paged when the worker dies and leads stop being processed.
 */
import { NextResponse } from "next/server";
import { readWorkerLiveness } from "@/core/health/workerHeartbeat";

export const dynamic = "force-dynamic"; // never cache a liveness probe

export async function GET() {
  try {
    const worker = await readWorkerLiveness();
    return NextResponse.json(
      { status: worker.healthy ? "ok" : "stale", worker },
      { status: worker.healthy ? 200 : 503 },
    );
  } catch (err) {
    // DB unreachable (or table missing) — we can't confirm liveness, so report
    // unhealthy rather than a misleading 200.
    return NextResponse.json(
      { status: "error", detail: String(err) },
      { status: 503 },
    );
  }
}
