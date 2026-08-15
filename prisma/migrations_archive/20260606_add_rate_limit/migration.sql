-- CreateTable: RateLimit
-- Global fixed-window rate-limit counter shared across all web instances.
-- Replaces the old per-process in-memory limiter so the limit is enforced
-- globally. One row per (key, windowStart); incremented atomically via upsert.
CREATE TABLE "RateLimit" (
    "key" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "RateLimit_pkey" PRIMARY KEY ("key", "windowStart")
);

-- CreateIndex: prune expired windows efficiently
CREATE INDEX "RateLimit_windowStart_idx" ON "RateLimit"("windowStart");
