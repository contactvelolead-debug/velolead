-- AlterTable: add the WhatsApp provider abstraction columns to WhatsAppAccount.
-- Additive + idempotent. Existing rows default to "meta_cloud" so current Meta
-- behaviour is unchanged. providerConfig holds BSP-specific NON-SECRET fields
-- (null for meta_cloud); BSP secrets continue to live in accessTokenEnc.
ALTER TABLE "WhatsAppAccount" ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'meta_cloud';
ALTER TABLE "WhatsAppAccount" ADD COLUMN IF NOT EXISTS "providerConfig" JSONB;
