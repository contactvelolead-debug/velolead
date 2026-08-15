-- Phase 1 "deal locking": the AI locks a TIME at the yes-moment instead of
-- parking a buying-intent lead with "our team will contact you shortly".
--
-- Purely ADDITIVE: new enum values, one new enum, one new table. No existing
-- column is altered or dropped, so this is safe to apply to the live database
-- while the app is serving traffic.
--
-- APPLY BY HAND (this DB is baselined — never `migrate deploy` / `db push`):
--   npx prisma db execute --schema prisma/schema.prisma \
--     --file prisma/migrations/20260809_add_appointment/migration.sql
--   npx prisma migrate resolve --applied 20260809_add_appointment
--
-- NOTE on ordering: `ALTER TYPE ... ADD VALUE` may not be USED in the same
-- transaction that adds it. Nothing below writes an EventType row, so the two
-- halves are safe together — the new values are only ever written at runtime.

-- ── 1. New pipeline event types ──────────────────────────────────────────────
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_PROPOSED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_BOOKED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_CANCELLED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_REMINDED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_NO_CAPACITY';

-- ── 2. Appointment status ────────────────────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE "AppointmentStatus" AS ENUM ('PROPOSED','CONFIRMED','CANCELLED','COMPLETED','NO_SHOW');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 3. Appointment ───────────────────────────────────────────────────────────
-- scheduledFor is NULLABLE on purpose: a PROPOSED appointment has no fixed time
-- yet — it holds capacity across every slot listed in proposedSlots until either
-- the lead picks one or the hold window expires (see core/booking/capacity.ts).
CREATE TABLE IF NOT EXISTS "Appointment" (
  "id"            TEXT NOT NULL,
  "orgId"         TEXT NOT NULL,
  "leadId"        TEXT NOT NULL,
  "scheduledFor"  TIMESTAMP(3),
  "durationMins"  INTEGER NOT NULL DEFAULT 30,
  "status"        "AppointmentStatus" NOT NULL DEFAULT 'PROPOSED',
  "proposedSlots" JSONB,
  "reofferCount"  INTEGER NOT NULL DEFAULT 0,
  "confirmedAt"   TIMESTAMP(3),
  "cancelledAt"   TIMESTAMP(3),
  "remindedAt24"  TIMESTAMP(3),
  "remindedAt2"   TIMESTAMP(3),
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Appointment_pkey" PRIMARY KEY ("id")
);

DO $$ BEGIN
  ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_leadId_fkey"
    FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Capacity counting scans by (org, time); the lead pages look up by (lead, status).
CREATE INDEX IF NOT EXISTS "Appointment_orgId_scheduledFor_idx" ON "Appointment"("orgId", "scheduledFor");
CREATE INDEX IF NOT EXISTS "Appointment_leadId_status_idx"      ON "Appointment"("leadId", "status");
CREATE INDEX IF NOT EXISTS "Appointment_orgId_status_idx"       ON "Appointment"("orgId", "status");
