import { NextResponse } from "next/server";
import { db } from "@/db/prisma";
import { readWorkerLiveness } from "@/core/health/workerHeartbeat";

export const dynamic = "force-dynamic"; // never cache health

export async function GET() {
  // DB liveness drives THIS endpoint's status (it's the web service's own check).
  try {
    await db.$queryRaw`SELECT 1`;
  } catch (err) {
    return NextResponse.json(
      { status: "error", db: "down", detail: String(err) },
      { status: 503 },
    );
  }

  // Worker liveness is reported for visibility but does NOT fail this endpoint —
  // a dead worker shouldn't restart the web tier. Poll /api/health/worker for a
  // worker-down alert (it returns 503 when the heartbeat is stale).
  let worker = null;
  try {
    worker = await readWorkerLiveness();
  } catch {
    /* best-effort — never let the worker read break the web health check */
  }

  return NextResponse.json({ status: "ok", db: "ok", worker });
}
