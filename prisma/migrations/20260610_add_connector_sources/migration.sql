-- Register the two native-connector source types (additive, idempotent).
ALTER TYPE "LeadSourceType" ADD VALUE IF NOT EXISTS 'EMAIL_INBOX';
ALTER TYPE "LeadSourceType" ADD VALUE IF NOT EXISTS 'GOOGLE_ADS';
