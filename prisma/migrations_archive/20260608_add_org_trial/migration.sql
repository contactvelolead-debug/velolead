-- AlterTable: Organization — add trialEndsAt (self-serve 14-day trial)
-- Set to now + 14 days on fresh-org signup (src/auth/currentUser.ts). While the
-- trial is unexpired and there is no ACTIVE paid subscription, the org has full
-- access capped at Starter limits (500 leads/month). NULL = never had a trial.
ALTER TABLE "Organization" ADD COLUMN IF NOT EXISTS "trialEndsAt" TIMESTAMP(3);
