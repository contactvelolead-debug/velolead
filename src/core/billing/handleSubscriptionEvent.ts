/**
 * Processes a verified Razorpay subscription webhook event.
 *
 * This function is called AFTER signature verification and idempotency checks.
 * It updates our Subscription row based on the event type.
 *
 * planKey is read from subscription.notes (set by us at creation time),
 * NEVER from the client or from the event's plan_id field.
 */
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";
import { isAgencyPlan } from "@/billing/plans";
import type { SubscriptionStatus } from "@prisma/client";

// ── Razorpay webhook payload types (subset we use) ────────────────────────────

interface RzpSubscriptionEntity {
  id:            string; // sub_xxx
  plan_id:       string; // plan_xxx — NOT used for planKey; we use notes
  status:        string;
  current_start: number | null; // Unix timestamp
  current_end:   number | null; // Unix timestamp
  customer_id?:  string; // cust_xxx
  notes: {
    orgId?:   string;
    planKey?: string;
    [key: string]: string | undefined;
  };
}

interface RzpWebhookPayload {
  event:      string; // e.g. "subscription.activated"
  created_at: number;
  payload: {
    subscription?: {
      entity: RzpSubscriptionEntity;
    };
  };
}

// ── Event → status mapping ─────────────────────────────────────────────────────

const EVENT_STATUS_MAP: Record<string, SubscriptionStatus> = {
  "subscription.activated": "ACTIVE",
  "subscription.charged":   "ACTIVE",
  "subscription.halted":    "HALTED",
  "subscription.cancelled": "CANCELLED",
  "subscription.completed": "COMPLETED",
  "subscription.expired":   "EXPIRED",
  // "subscription.pending" and "subscription.paused" are not mapped —
  // we leave status unchanged for events we don't explicitly handle.
};

// ── Handler ────────────────────────────────────────────────────────────────────

export async function handleSubscriptionEvent(
  payload: RzpWebhookPayload,
  eventId: string,
): Promise<void> {
  const entity = payload.payload.subscription?.entity;
  if (!entity) {
    // MUST throw, not return. The route inserts the ProcessedWebhookEvent row
    // BEFORE calling us, and only removes it in its catch block. Returning
    // cleanly here would leave that idempotency row in place and send Razorpay a
    // 200 — so the event is never retried and never processed. On an
    // `activated` event that means a customer who paid is never switched on.
    // Throwing lets the route roll the row back and return 500, so Razorpay
    // retries and the failure is visible instead of silent.
    logger.error({ event: payload.event, eventId }, "billing: webhook has no subscription entity");
    throw new Error(`billing: ${payload.event} carried no subscription entity (eventId=${eventId})`);
  }

  const razorpaySubId = entity.id;
  const newStatus = EVENT_STATUS_MAP[payload.event];

  // Find our subscription by Razorpay's subscription ID.
  const subscription = await db.subscription.findUnique({
    where: { razorpaySubId },
  });

  if (!subscription) {
    // Same trap as the missing-entity case above: the route has already written
    // the idempotency row, so returning cleanly here burns the event id and
    // Razorpay never retries. The usual cause is a RACE — the webhook beating
    // our own checkout write — and that resolves on the very next attempt, so
    // throwing is what makes the customer's plan actually activate.
    //
    // For a subscription genuinely created by hand in the Razorpay dashboard
    // there is no local row to find and retries will keep failing; Razorpay
    // gives up after its retry window and the error is visible in Sentry, which
    // is the correct outcome — far better than silently never activating a
    // customer who has paid.
    logger.error({ razorpaySubId, event: payload.event, eventId }, "billing: no local subscription for razorpaySubId");
    throw new Error(`billing: no local subscription for ${razorpaySubId} (event=${payload.event}, eventId=${eventId})`);
  }

  // Build the update payload
  const update: Parameters<typeof db.subscription.update>[0]["data"] = {
    updatedAt: new Date(),
  };

  if (newStatus) {
    update.status = newStatus;
  }

  // Update period dates on activation and each charge
  if (payload.event === "subscription.activated" || payload.event === "subscription.charged") {
    if (entity.current_start) {
      update.currentPeriodStart = new Date(entity.current_start * 1000);
    }
    if (entity.current_end) {
      update.currentPeriodEnd = new Date(entity.current_end * 1000);
    }
  }

  // Capture customer ID if Razorpay provides one
  if (entity.customer_id && !subscription.razorpayCustomerId) {
    update.razorpayCustomerId = entity.customer_id;
  }

  await db.subscription.update({
    where: { razorpaySubId },
    data:  update,
  });

  // ── Auto-provision agency mode ────────────────────────────────────────────
  // Agency mode used to require a human flipping Organization.type in the DB,
  // which does not survive past a handful of customers. An org that activates
  // an agency plan is promoted here instead, so onboarding the thousandth
  // agency costs exactly the same as the first: nothing.
  //
  // planKey comes from subscription.notes (set by us at checkout), never from
  // the client — so this cannot be self-granted by a forged payload.
  //
  // Deliberately one-way: a lapsed or downgraded agency KEEPS type=AGENCY so it
  // can still see the clients it created. Access is already handled correctly
  // elsewhere — resolveBillingState() pauses outreach for those clients the
  // moment the agency's subscription stops being ACTIVE, and the client-slot
  // check blocks adding more. Reverting the type would orphan live client data.
  if (newStatus === "ACTIVE" && isAgencyPlan(entity.notes?.planKey)) {
    const promoted = await db.organization.updateMany({
      where: { id: subscription.orgId, type: "STANDARD" },
      data:  { type: "AGENCY" },
    });
    if (promoted.count > 0) {
      logger.info(
        { orgId: subscription.orgId, planKey: entity.notes?.planKey },
        "billing: org promoted to AGENCY on agency-plan activation",
      );
    }
  }

  logger.info(
    {
      orgId:          subscription.orgId,
      razorpaySubId,
      event:          payload.event,
      newStatus:      newStatus ?? "(no change)",
      eventId,
    },
    "billing: subscription event processed",
  );
}
