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
import { getPlan, subscriptionTotalCount, type PlanKey } from "@/billing/plans";
import { getRazorpay, isRazorpayConfigured } from "@/lib/razorpay";
import { resolveBillingState } from "@/core/billing/billingScope";
import { startPlanCheckout } from "@/core/billing/planCheckout";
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

  // Changing the plan spends the business's money. A salesperson — an agency's
  // telecaller — must not be able to start a checkout or switch plans.
  if (session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Only an admin can change the plan." }, { status: 403 });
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

  // ── One checkout at a time, per org ───────────────────────────────────────
  // Read-then-write: two interleaving checkouts would BOTH create a subscription
  // at Razorpay, and only one id would survive in the row — the other would keep
  // charging the customer with nothing local pointing at it. A double click on
  // Subscribe is enough to do it, so they are serialised per org.
  //
  // The lock is transaction-scoped (pg_advisory_xact_lock), NOT session-scoped:
  // Prisma hands out a pooled connection per query, so a session lock taken on
  // one connection and released on another would leak and lock the org out for
  // good. $transaction pins one connection for the whole callback and the lock is
  // released by COMMIT/ROLLBACK however we leave.
  //
  // It BLOCKS rather than rejecting: a second checkout waits its turn, then
  // re-reads the row and parks its own pending id — no error shown to the
  // customer. The timeouts bound the Razorpay call made inside.
  return db.$transaction(async (tx) => {
    // $executeRaw, NOT $queryRaw: pg_advisory_xact_lock returns void, and Prisma
    // cannot deserialise a void column — it throws "Failed to deserialize column of
    // type 'void'", which turned every call here into a 500.
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(${QUOTA_LOCK_NAMESPACE}::int, ${orgQuotaLockKey(orgId)}::int)`;

    // ── What this route deliberately does NOT do ────────────────────────────
    // It does not cancel the old subscription, and it does not move an ACTIVE
    // customer's status. Both used to happen here, before the Razorpay modal had
    // even rendered, so opening a plan change cost a paying customer their
    // dashboard and paused their leads — permanently if they then dismissed the
    // modal. Cutover now happens in the subscription.activated webhook, which is
    // the only signed proof that the money actually moved.
    // See @/core/billing/planCheckout.
    const result = await startPlanCheckout(
      { orgId, planKey: plan.key, razorpayPlanId },
      {
        findSubscription: async (id) =>
          tx.subscription.findUnique({
            where:  { orgId: id },
            select: {
              razorpaySubId: true, planKey: true, status: true,
              pendingRazorpaySubId: true, pendingPlanKey: true,
            },
          }),

        createRazorpaySubscription: async ({ planId, orgId: oid, planKey }) =>
          getRazorpay().subscriptions.create({
            plan_id:         planId,
            customer_notify: 1,
            quantity:        1,
            // Razorpay rejects 0 and has no open-ended subscription: it must be
            // bounded, up to 100 years. See subscriptionTotalCount.
            total_count:     subscriptionTotalCount(plan.cycle),
            // notes is read back by the webhook from Razorpay's servers, never
            // from a future client request.
            notes: { orgId: oid, planKey },
          }) as Promise<{ id: string }>,

        savePending: async (id, pending) => {
          await tx.subscription.update({ where: { orgId: id }, data: pending });
        },

        saveFresh: async (id, fresh) => {
          await tx.subscription.upsert({
            where:  { orgId: id },
            create: { orgId: id, ...fresh, status: "CREATED" },
            update: {
              ...fresh,
              status:               "CREATED",
              currentPeriodStart:   null,
              currentPeriodEnd:     null,
              // A previous abandoned checkout must not linger and later be
              // promoted by a stray webhook.
              pendingRazorpaySubId: null,
              pendingPlanKey:       null,
              pendingStartedAt:     null,
            },
          });
        },
      },
    );

    if (!result.ok) {
      logger.error({ orgId, planKey: plan.key }, "billing/checkout: could not create Razorpay subscription");
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    logger.info(
      { orgId, planKey: plan.key, razorpaySubId: result.razorpaySubId, mode: result.mode },
      result.mode === "pending"
        ? "billing/checkout: plan change started — current plan untouched until the webhook confirms payment"
        : "billing/checkout: subscription created",
    );

    return NextResponse.json({
      subscriptionId: result.razorpaySubId,
      // Publishable key — safe to send to the client
      keyId: env.RAZORPAY_KEY_ID,
    });
  }, { timeout: 30_000, maxWait: 15_000 });
}
