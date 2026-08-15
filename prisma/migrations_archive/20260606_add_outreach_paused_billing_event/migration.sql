-- Add a new EventType for billing-paused outreach (org has no active subscription).
-- Postgres 12+ allows adding an enum value outside a transaction; IF NOT EXISTS makes
-- this migration safe to re-run.
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'OUTREACH_PAUSED_BILLING';
