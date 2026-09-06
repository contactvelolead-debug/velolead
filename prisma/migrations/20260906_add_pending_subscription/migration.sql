-- A plan change must not disturb the subscription the customer is still paying
-- for. The new Razorpay subscription is parked in these columns until its
-- subscription.activated webhook arrives, then promoted.
ALTER TABLE "Subscription" ADD COLUMN "pendingRazorpaySubId"  TEXT;
ALTER TABLE "Subscription" ADD COLUMN "pendingPlanKey"        TEXT;
ALTER TABLE "Subscription" ADD COLUMN "pendingStartedAt"      TIMESTAMP(3);
ALTER TABLE "Subscription" ADD COLUMN "orphanedRazorpaySubId" TEXT;

-- The webhook matches an incoming event against this column, so it must be a
-- unique key exactly like razorpaySubId. Postgres treats each NULL as distinct,
-- so every org without an in-flight checkout is unaffected.
CREATE UNIQUE INDEX "Subscription_pendingRazorpaySubId_key"
  ON "Subscription"("pendingRazorpaySubId");
