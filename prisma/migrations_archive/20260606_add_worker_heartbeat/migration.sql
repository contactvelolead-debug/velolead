-- CreateTable: WorkerHeartbeat
-- Single-row liveness marker the background worker updates on a short interval.
-- The health endpoint reads lastBeatAt to detect a dead worker (which would
-- silently strand every lead). The id is a fixed "worker" sentinel.
CREATE TABLE "WorkerHeartbeat" (
    "id"         TEXT NOT NULL,
    "lastBeatAt" TIMESTAMP(3) NOT NULL,
    "startedAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pid"        INTEGER,
    CONSTRAINT "WorkerHeartbeat_pkey" PRIMARY KEY ("id")
);
