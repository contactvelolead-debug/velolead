-- Human takeover: the moment a person replies to a lead — from the WhatsApp
-- Business app on their phone (coexistence echo), from the dashboard, or by
-- relaying through WhatsApp — the AI stops answering that lead until someone
-- presses "Let AI continue". Without this the AI kept replying alongside the
-- owner, and the customer got two voices at once.
--
-- Additive only. Both columns are nullable: NULL means "AI active", which is
-- every existing lead, so nothing changes for anyone already running.
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "aiPausedAt"     TIMESTAMP(3);
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "aiPausedReason" TEXT;

-- Visible on the lead's event log: when a person took over, and when the AI was
-- handed the conversation back.
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'HUMAN_TAKEOVER';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'AI_RESUMED';
