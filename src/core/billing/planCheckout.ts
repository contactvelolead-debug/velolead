/**
 * Starting a checkout, and completing it when the webhook says the money moved.
 *
 * ── The rule this module exists to enforce ───────────────────────────────────
 * A customer who merely OPENS a plan change must lose nothing. Not their access,
 * not their outreach, not the subscription they are still paying for.
 *
 * Before this, /api/billing/checkout did all of the following before the Razorpay
 * modal had even rendered: cancelled the live subscription at Razorpay, and
 * overwrote the local row's status with CREATED. CREATED is in
 * BLOCKED_SUBSCRIPTION_STATUSES, so hasAccess() went false, the dashboard
 * redirected to /billing and getLeadUsage() paused every lead. If the customer
 * then dismissed the modal — or lost signal — that state was permanent: no
 * subscription at Razorpay, a blocked row locally, and the record of the plan
 * they used to pay for overwritten.
 *
 * So the two halves are split:
 *
 *   startPlanCheckout()  — creates the Razorpay subscription and parks its id in
 *                          pendingRazorpaySubId. Touches NOTHING a live customer
 *                          depends on. Cancels nothing.
 *   completePlanSwitch() — runs from the subscription.activated webhook, which is
 *                          the only signed proof that payment happened. Cancels
 *                          the OLD subscription, then promotes pending → current.
 *
 * IO is injected so both halves are testable without a database, a network, or a
 * Razorpay account — the same pattern billingScope.ts and findLead.ts already use.
 */
import type { SubscriptionStatus } from "@prisma/client";

// ── Shared shapes ────────────────────────────────────────────────────────────

/** The subset of a Subscription row these decisions need. */
export interface ExistingSubscription {
  razorpaySubId:        string;
  planKey:              string;
  status:               SubscriptionStatus;
  pendingRazorpaySubId: string | null;
  pendingPlanKey:       string | null;
}

/**
 * True when the org currently has entitlements a checkout must not disturb.
 *
 * Deliberately ACTIVE only. A CREATED or HALTED row has never successfully paid
 * (or has stopped paying), so it is already blocked and a new checkout is free to
 * replace it — parking that in `pending` instead would leave the org blocked with
 * no way to become unblocked.
 */
export function hasLiveEntitlement(existing: ExistingSubscription | null): boolean {
  return existing?.status === "ACTIVE";
}

// ── Starting a checkout ──────────────────────────────────────────────────────

export interface StartCheckoutDeps {
  /** Read the org's current subscription row, if any. */
  findSubscription(orgId: string): Promise<ExistingSubscription | null>;
  /** Create the subscription at Razorpay. Throws on failure. */
  createRazorpaySubscription(args: {
    planId: string; orgId: string; planKey: string;
  }): Promise<{ id: string }>;
  /** Park a new subscription id WITHOUT touching status/razorpaySubId/planKey. */
  savePending(orgId: string, pending: {
    pendingRazorpaySubId: string; pendingPlanKey: string; pendingStartedAt: Date;
  }): Promise<void>;
  /** Take the row over outright — only for an org with no live entitlement. */
  saveFresh(orgId: string, fresh: { razorpaySubId: string; planKey: string }): Promise<void>;
  now?(): Date;
}

export type StartCheckoutResult =
  | { ok: true; razorpaySubId: string; mode: "pending" | "fresh" }
  | { ok: false; error: string; status: number };

/**
 * Create the Razorpay subscription and record it in the safe place.
 *
 * NOTHING here cancels anything, and nothing here moves an ACTIVE customer into a
 * blocking status. If the customer never pays, the worst outcome is an unused
 * Razorpay subscription and a stale `pending*` triple — both visible to the
 * reconciliation sweep, and neither costing the customer their product.
 */
export async function startPlanCheckout(
  { orgId, planKey, razorpayPlanId }: { orgId: string; planKey: string; razorpayPlanId: string },
  deps: StartCheckoutDeps,
): Promise<StartCheckoutResult> {
  const now      = deps.now?.() ?? new Date();
  const existing = await deps.findSubscription(orgId);

  let rzpSub: { id: string };
  try {
    // notes carries the canonical orgId + planKey so the webhook reads them from
    // Razorpay's servers rather than from any future client request.
    rzpSub = await deps.createRazorpaySubscription({ planId: razorpayPlanId, orgId, planKey });
  } catch {
    return { ok: false, error: "Failed to create subscription — please try again", status: 502 };
  }

  // A customer with a live plan keeps it. The new subscription waits in `pending`
  // until its own activated webhook arrives.
  if (hasLiveEntitlement(existing)) {
    await deps.savePending(orgId, {
      pendingRazorpaySubId: rzpSub.id,
      pendingPlanKey:       planKey,
      pendingStartedAt:     now,
    });
    return { ok: true, razorpaySubId: rzpSub.id, mode: "pending" };
  }

  // No live entitlement: first-ever checkout, or a terminal/blocked row being
  // replaced. Status stays CREATED — a never-paid org must remain blocked, or
  // starting a checkout and abandoning it would hand out the product for free.
  await deps.saveFresh(orgId, { razorpaySubId: rzpSub.id, planKey });
  return { ok: true, razorpaySubId: rzpSub.id, mode: "fresh" };
}

// ── Completing the switch, from the webhook ──────────────────────────────────

export interface CompleteSwitchDeps {
  /** Cancel a subscription at Razorpay. Throws on failure. */
  cancelRazorpaySubscription(razorpaySubId: string): Promise<void>;
  /** Promote pending → current, clearing the pending triple in one write. */
  promote(orgId: string, args: {
    razorpaySubId: string; planKey: string; orphanedRazorpaySubId: string | null;
  }): Promise<void>;
  /** Escalate an old subscription we could not cancel. */
  reportOrphan(details: { orgId: string; orphanedRazorpaySubId: string; error: string }): void;
}

export type CompleteSwitchOutcome =
  /** Cut over. `orphaned` is set when the old subscription is still billable. */
  | { kind: "switched"; from: string; to: string; orphaned: string | null }
  /** This event is not a pending cutover — the caller handles it normally. */
  | { kind: "not_a_switch" };

/**
 * Promote a pending subscription once its payment is confirmed.
 *
 * ── Why the cancel lives HERE and not in checkout ────────────────────────────
 * A frontend redirect or a modal callback is not proof of payment; the signed
 * webhook is. Cancelling in the checkout route meant a customer who abandoned
 * the modal had already lost their old subscription.
 *
 * ── Why a failed cancel does NOT abort here ──────────────────────────────────
 * By this point the customer has paid for the new plan. Refusing to promote
 * would leave them paying for a plan they cannot use — strictly worse. So the
 * switch completes, and the un-cancelled old id is written to
 * orphanedRazorpaySubId and escalated, so it is visible and actionable instead
 * of silently billing forever with nothing pointing at it. That is the failure
 * mode this whole change exists to remove; it must never be swallowed again.
 *
 * Idempotent: a re-delivered webhook whose id is already the current
 * razorpaySubId returns "not_a_switch", so nothing is cancelled or charged twice.
 */
export async function completePlanSwitch(
  { orgId, eventSubId, existing }: {
    orgId: string;
    eventSubId: string;
    existing: ExistingSubscription;
  },
  deps: CompleteSwitchDeps,
): Promise<CompleteSwitchOutcome> {
  // Not the pending one → an ordinary event for the current subscription.
  if (existing.pendingRazorpaySubId !== eventSubId) return { kind: "not_a_switch" };

  const oldSubId = existing.razorpaySubId;

  let orphaned: string | null = null;
  if (oldSubId && oldSubId !== eventSubId) {
    try {
      await deps.cancelRazorpaySubscription(oldSubId);
    } catch (err) {
      orphaned = oldSubId;
      deps.reportOrphan({ orgId, orphanedRazorpaySubId: oldSubId, error: String(err) });
    }
  }

  await deps.promote(orgId, {
    razorpaySubId:         eventSubId,
    // Fall back to the current plan key if pendingPlanKey is somehow unset —
    // never write null over a real plan and leave the org with no entitlements.
    planKey:               existing.pendingPlanKey ?? existing.planKey,
    orphanedRazorpaySubId: orphaned,
  });

  return { kind: "switched", from: oldSubId, to: eventSubId, orphaned };
}
