-- AlterEnum: EventType — add FAIR_USE_CAP_REACHED
-- Emitted when an org exceeds its plan's fair-use lead cap: automated outreach is
-- paused (lead is still stored) and the event surfaces the org for upsell/overage.
-- New enum values cannot be used in the same transaction in PG < 12; run outside a tx.
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'FAIR_USE_CAP_REACHED';
