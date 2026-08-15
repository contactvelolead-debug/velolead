-- CreateTable
-- Per-org business catalog. Additive + idempotent so it is safe to re-apply.
CREATE TABLE IF NOT EXISTS "Offering" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "description" TEXT,
    "priceText" TEXT,
    "options" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Offering_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Offering_orgId_idx" ON "Offering"("orgId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'Offering_orgId_fkey'
    ) THEN
        ALTER TABLE "Offering" ADD CONSTRAINT "Offering_orgId_fkey"
            FOREIGN KEY ("orgId") REFERENCES "Organization"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;
