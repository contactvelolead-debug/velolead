/**
 * POST /api/billing/checkout
 *
 * Creates a Razorpay subscription and a local Subscription row, then returns
 * the subscription ID and publishable key so the client can open Razorpay checkout.
 *
 * Security contract:
 *   - planKey is validated against our server-side PLAN_CATALOG.
 *   - The Razorpay plan ID is read from our catalog (env var), NEVER from the
 *     client request body.
 *   - org ID and planKey are embedded in subscription.notes so the webhook
 *     can read them authoritatively without trusting future client input.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/auth/currentUser";
import { getPlan, type PlanKey } from "@/billing/plans";
import { getRazorpay, isRazorpayConfigured } from "@/lib/razorpay";
import { resolveBillingState } from "@/core/billing/billingScope";
import { env } from "@/lib/env";
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";
import { QUOTA_LOCK_NAMESPACE, orgQuotaLockKey } from "@/queue/withCronLock";

export const dynamic = "force-dynamic";

const schema = z.object({
  planKey: z.string(),
});

export async function POST(req: NextRequest) {
  const session = await getCurrentUser();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = schema.safeParse(await req.json());
  if (!body.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // Validate planKey against server-side catalog — reject anything unknown.
  const plan = getPlan(body.data.planKey);
  if (!plan) {
    return NextResponse.json({ error: "Unknown plan" }, { status: 400 });
  }

  // Fail fast and clearly when billing isn't set up, instead of throwing deeper in.
  if (!isRazorpayConfigured()) {
    logger.error({}, "billing/checkout: Razorpay keys not configured");
    return NextResponse.json(
      { error: "Billing is not available — contact support" },
      { status: 503 },
    );
  }

  const razorpayPlanId = plan.razorpayPlanId();
  if (!razorpayPlanId) {
    logger.error({ planKey: plan.key }, "billing/checkout: Razorpay plan ID not configured");
    return NextResponse.json(
      { error: "Plan not available — contact support" },
      { status: 503 },
    );
  }

  const orgId = session.org.id;

  // A managed client org is paid for by its agency. Without this guard a client
  // could open a SECOND subscription for a business the agency already pays for —
  // double-billing the end customer and splitting the pooled lead allowance.
  const billing = await resolveBillingState(orgId);
  if (billing.inherited) {
    logger.warn({ orgId, billingOrgId: billing.billingOrgId }, "billing/checkout: client org cannot subscribe — billed by its agency");
    return NextResponse.json(
      { error: "This business is billed by your agency — no separate plan is needed." },
      { status: 403 },
    );
  }

  // ── Prevent a double-charge on plan change/upgrade ────────────────────────
  // If the org already has a Razorpay subscription, cancel it BEFORE creating the
  // new one. Otherwise the old subscription keeps billing forever at Razorpay: the
  // upsert below overwrites our razorpaySubId, so the old sub's charge webhooks no
  // longer match any row and its recurring charges become invisible double-billing.
  //
  // We cancel-at-cycle-end for an ACTIVE sub (the customer keeps the time they
  // already paid for; the old plan simply never renews) and cancel immediately for
  // a never-paid CREATED/HALTED sub (nothing to preserve). Either way the org is
  // left with exactly one subscription that will bill going forward. Best-effort:
  // if the old sub is already gone on Razorpay's side we log and continue so a
  // stale row can never block a fresh checkout.
  // ── One checkout at a time, per org ───────────────────────────────────────
  // Read-old-sub → cancel → create-new → overwrite is a read-then-write, and two
  // of them interleaving is not cosmetic: BOTH create a subscription at Razorpay,
  // only the last is written to razorpaySubId, and the other keeps charging the
  // customer every month with no local row for its webhooks to match. A double
  // click on Subscribe is enough to do it.
  //
  // The lock is transaction-scoped (pg_advisory_xact_lock), NOT session-scoped:
  // Prisma hands out a pooled connection per query, so a session lock taken on
  // one connection and released on another would leak and lock the org out for
  // good. $transaction pins one connection for the whole callback, and the lock
  // is released by COMMIT/ROLLBACK no matter how we leave.
  //
  // It BLOCKS rather than rejecting. A second checkout that waits its turn then
  // re-reads `existing`, finds the subscription the first one just made, and
  // cancels it before creating its own — so serialising is enough to guarantee
  // exactly one live subscription, with no error shown to the customer. The
  // timeouts bound the Razorpay calls made inside; on breach the transaction
  // rolls back and the customer sees the same 502 as any other failure.
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(${QUOTA_LOCK_NAMESPACE}::int, ${orgQuotaLockKey(orgId)}::int)`;

    const existing = await tx.subscription.findUnique({
      where:  { orgId },
      select: { razorpaySubId: true, status: true },
    });
    const TERMINAL: ReadonlyArray<string> = ["CANCELLED", "COMPLETED", "EXPIRED"];
    if (existing?.razorpaySubId && !TERMINAL.includes(existing.status)) {
      const atCycleEnd = existing.status === "ACTIVE";
      try {
        await getRazorpay().subscriptions.cancel(existing.razorpaySubId, atCycleEnd);
        logger.info(
          { orgId, oldSubId: existing.razorpaySubId, atCycleEnd },
          "billing/checkout: cancelled previous subscription before plan change",
        );
      } catch (err) {
        logger.warn(
          { orgId, oldSubId: existing.razorpaySubId, err: String(err) },
          "billing/checkout: could not cancel previous subscription — continuing",
        );
      }
    }

    try {
      // Create the subscription on Razorpay's side.
      // notes embeds the canonical planKey and orgId so the webhook can read
      // them from Razorpay's servers — never from a future client request.
      const rzpSub = await getRazorpay().subscriptions.create({
        plan_id:         razorpayPlanId,
        customer_notify: 1,
        quantity:        1,
        total_count:     0, // 0 = recurring until cancelled
        notes: {
          orgId:   orgId,
          planKey: plan.key,
        },
      });

      // Persist the subscription row immediately so the webhook can match by razorpaySubId.
      await tx.subscription.upsert({
        where:  { orgId },
        create: {
          orgId,
          razorpaySubId: rzpSub.id,
          planKey:       plan.key,
          status:        "CREATED",
        },
        update: {
          razorpaySubId: rzpSub.id,
          planKey:       plan.key,
          status:        "CREATED",
          // Reset period dates — new subscription
          currentPeriodStart: null,
          currentPeriodEnd:   null,
        },
      });

      logger.info(
        { orgId, planKey: plan.key, razorpaySubId: rzpSub.id },
        "billing/checkout: subscription created",
      );

      return NextResponse.json({
        subscriptionId: rzpSub.id,
        // Publishable key — safe to send to the client
        keyId: env.RAZORPAY_KEY_ID,
      });
    } catch (err) {
      logger.error({ orgId, err }, "billing/checkout: failed to create Razorpay subscription");
      return NextResponse.json(
        { error: "Failed to create subscription — please try again" },
        { status: 502 },
      );
    }
  }, { timeout: 30_000, maxWait: 15_000 });
}
