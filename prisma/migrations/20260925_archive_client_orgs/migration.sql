-- An agency's client slots are what it pays for, and nothing could ever give one
-- back. A client that churned, or a duplicate created while testing, occupied a
-- slot for the life of the account.
--
-- Archiving frees the slot without destroying the lead history: the row stays,
-- but it leaves the agency's billing scope, disappears from the client list, and
-- its ingest key stops accepting new leads. NULL means active, so every existing
-- row is active and nothing changes for anyone already running.
ALTER TABLE "Organization" ADD COLUMN "archivedAt" TIMESTAMP(3);

-- Every hot path filters clients by agency AND active state: the billing scope,
-- the slot count inside the quota lock, and the agency list page.
CREATE INDEX "Organization_agencyId_archivedAt_idx"
  ON "Organization"("agencyId", "archivedAt");
