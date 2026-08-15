-- CreateEnum: OrgType
CREATE TYPE "OrgType" AS ENUM ('STANDARD', 'AGENCY', 'CLIENT');

-- AlterTable: Organization — add type + agencyId (self-referential)
ALTER TABLE "Organization"
    ADD COLUMN "type"     "OrgType" NOT NULL DEFAULT 'STANDARD',
    ADD COLUMN "agencyId" TEXT;

CREATE INDEX "Organization_agencyId_idx" ON "Organization"("agencyId");

ALTER TABLE "Organization"
    ADD CONSTRAINT "Organization_agencyId_fkey"
    FOREIGN KEY ("agencyId") REFERENCES "Organization"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable: Lead — add assignedAt timestamp
ALTER TABLE "Lead" ADD COLUMN "assignedAt" TIMESTAMP(3);

-- AlterEnum: EventType — add LEAD_ASSIGNED
-- Postgres allows adding new values with ALTER TYPE … ADD VALUE.
-- Note: new enum values cannot be used inside the same transaction in PG < 12.
--       Run this migration outside a transaction or commit before using the value.
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'LEAD_ASSIGNED';
