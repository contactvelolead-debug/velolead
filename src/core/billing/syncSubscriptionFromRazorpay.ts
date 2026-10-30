/**
 * Pull-based safety net: activate a subscription the customer has already paid
 * for, by ASKING Razorpay, when the webhook never arrived.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 * A Subscription becomes ACTIVE in exactly one place — handleSubscriptionEvent,
 * reached only from the signed webhook. Checkout parks the new id and activates
 * nothing; the browser just redirects to /billing?subscribed=1. So a missing,
 * misconfigured or delayed webhook meant: Razorpay takes the money, our row stays
 * CREATED, and when the trial ends the customer is locked out of a product they
 * paid for, with nothing on screen saying why.
 *
 * The webhook stays the primary path. This only closes the gap behind it.
 *
 * ── The rules ────────────────────────────────────────────────────────────────
 * • ACTIVATE ONLY. Razorpay status "active" is the only status that means the
 *   money moved (handleSubscriptionEvent maps only activated/charged → ACTIVE,
 *   and both correspond to "active"). "authenticated" is a mandate with no charge
 *   yet; "pending"/"halted" are failed charges; the rest are terminal. None of
 *   them is ever written from here — stopping or downgrading a customer is a
 *   decision this path must never make.
 * • NO REIMPLEMENTATION. When it is paid we call handleSubscriptionEvent with a
 *   subscription.activated payload built from the FETCHED entity, so the
 *   pending→active cutover, orphan bookkeeping and agency promotion are exactly
 *   the webhook's.
 * • planKey COMES FROM RAZORPAY's notes (inside the fetched entity — set by us at
 *   checkout), never from a caller. This function takes no plan input at all, and
 *   refuses an entity whose notes.orgId is not this org.
 * • IDEMPOTENT. The webhook route claims Razorpay's event id in
 *   ProcessedWebhookEvent before applying; we claim a deterministic synthetic id,
 *   `pull:<subId>:activated:<current_start>`, the same way, and release it on
 *   failure. So repeated pulls (a customer refreshing /billing, the nightly sweep)
 *   apply once PER PAID BILLING PERIOD. Keying on the subscription alone made it
 *   once per subscription for ever: one that halted on a failed charge and then
 *   recovered could never be re-activated by a pull if the charged webhook also
 *   went missing. Razorpay moves current_start each time a period is paid. The
 *   prefix can never collide with a Razorpay event id, so the REAL webhook is
 *   still processed — and is harmless after a pull: the cutover only runs while
 *   pendingRazorpaySubId equals the event's id, which the first application clears.
 * • PLAN CHANGES WAIT. Activating a pending plan change cancels the customer's
 *   OLD subscription. If a pull and the real webhook ran in the same seconds they
 *   could both try that cancel, and the loser would raise a false "orphaned
 *   subscription" alert. A customer mid-switch is not locked out — they keep the
 *   ACTIVE plan they already had — so the pull leaves a pending switch alone for
 *   PENDING_GRACE_MINUTES, which the webhook comfortably beats when it exists.
 *   A first purchase cancels nothing, so it is pulled immediately.
 *
 * IO is injected (the pattern planCheckout.ts and reconcileSubscriptions.ts use)
 * so every rule above is tested without a database or a Razorpay account.
 */
import { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";
import { getRazorpay, isRazorpayConfigured } from "@/lib/razorpay";
import { handleSubscriptionEvent } from "@/core/billing/handleSubscriptionEvent";
import { logger } from "@/lib/logger";

/** How long a pending plan change is left to the webhook before we pull it. */
export const PENDING_GRACE_MINUTES = 15;

/** The only Razorpay status that means a payment went through. */
const PAID_STATUS = "active";

/** What Razorpay returns for one subscription (the fields we use). */
export interface RazorpaySubscriptionEntity {
  id:            string;
  plan_id:       string;
  status:        string;
  current_start: number | null;
  current_end:   number | null;
  customer_id?:  string;
  notes:         Record<string, string | undefined>;
}

/** The subset of our Subscription row the decision needs. */
export interface LocalSubscription {
  orgId:                string;
  razorpaySubId:        string;
  status:               string;
  pendingRazorpaySubId: string | null;
  pendingStartedAt:     Date | null;
}

export type SyncResult =
  | { kind: "not_configured" }
  | { kind: "no_subscription" }
  | { kind: "already_active" }
  | { kind: "pending_grace"; pendingRazorpaySubId: string }
  | { kind: "not_paid"; razorpaySubId: string; razorpayStatus: string }
  | { kind: "org_mismatch"; razorpaySubId: string }
  | { kind: "already_applied"; razorpaySubId: string }
  | { kind: "activated"; razorpaySubId: string; planKey: string | null };

export interface SyncDeps {
  isConfigured(): boolean;
  findSubscription(orgId: string): Promise<LocalSubscription | null>;
  fetchRazorpaySubscription(razorpaySubId: string): Promise<RazorpaySubscriptionEntity | null>;
  /** Claim the synthetic event id. false = already claimed (applied before). */
  claimEvent(eventId: string): Promise<boolean>;
  releaseEvent(eventId: string): Promise<void>;
  /** handleSubscriptionEvent, injected. */
  applyEvent(payload: Parameters<typeof handleSubscriptionEvent>[0], eventId: string): Promise<void>;
  now?(): Date;
}

/**
 * Deterministic id for a pulled activation — one per subscription per paid
 * billing period (current_start). Never collides with Razorpay's own event ids.
 */
export function pullEventId(razorpaySubId: string, currentStart: number | null): string {
  return `pull:${razorpaySubId}:activated:${currentStart ?? "none"}`;
}

/**
 * Which subscription id, if any, still needs activating — pending first (a plan
 * change), then the current id when the row is not ACTIVE (a first purchase).
 */
export function candidateToActivate(
  row: LocalSubscription,
  now: Date,
): { kind: "pending" | "fresh"; razorpaySubId: string } | { kind: "none" } | { kind: "grace"; razorpaySubId: string } {
  if (row.pendingRazorpaySubId) {
    const started = row.pendingStartedAt?.getTime() ?? 0;
    if (now.getTime() - started < PENDING_GRACE_MINUTES * 60_000) {
      return { kind: "grace", razorpaySubId: row.pendingRazorpaySubId };
    }
    return { kind: "pending", razorpaySubId: row.pendingRazorpaySubId };
  }
  if (row.status !== "ACTIVE") return { kind: "fresh", razorpaySubId: row.razorpaySubId };
  return { kind: "none" };
}

export async function syncSubscriptionFromRazorpay(orgId: string, deps: SyncDeps = liveSyncDeps()): Promise<SyncResult> {
  if (!deps.isConfigured()) return { kind: "not_configured" };

  const row = await deps.findSubscription(orgId);
  if (!row) return { kind: "no_subscription" };

  const now  = deps.now?.() ?? new Date();
  const pick = candidateToActivate(row, now);
  if (pick.kind === "none")  return { kind: "already_active" };
  if (pick.kind === "grace") return { kind: "pending_grace", pendingRazorpaySubId: pick.razorpaySubId };

  const entity = await deps.fetchRazorpaySubscription(pick.razorpaySubId);
  if (!entity || entity.id !== pick.razorpaySubId) {
    return { kind: "not_paid", razorpaySubId: pick.razorpaySubId, razorpayStatus: "not_found" };
  }

  // Never activate a subscription Razorpay says belongs to someone else. notes is
  // set by us at checkout; a mismatch means the ids got crossed, not a payment.
  if (entity.notes?.orgId && entity.notes.orgId !== orgId) {
    logger.error({ orgId, razorpaySubId: entity.id, notesOrgId: entity.notes.orgId }, "billing/pull: notes.orgId does not match — refusing");
    return { kind: "org_mismatch", razorpaySubId: entity.id };
  }

  // Activate only. Anything but "active" leaves our row exactly as it is.
  if (String(entity.status).toLowerCase() !== PAID_STATUS) {
    return { kind: "not_paid", razorpaySubId: entity.id, razorpayStatus: entity.status };
  }

  const eventId = pullEventId(entity.id, entity.current_start);
  if (!(await deps.claimEvent(eventId))) return { kind: "already_applied", razorpaySubId: entity.id };

  try {
    // The fetched entity, verbatim: planKey travels inside entity.notes, exactly
    // as it does on a real webhook. Nothing from the caller is added.
    await deps.applyEvent(
      {
        event:      "subscription.activated",
        created_at: Math.floor(now.getTime() / 1000),
        payload:    { subscription: { entity } },
      },
      eventId,
    );
  } catch (err) {
    // Same contract as the webhook route: release the claim so the next pull can
    // try again, instead of a burned id that silently blocks activation for ever.
    await deps.releaseEvent(eventId).catch(() => undefined);
    throw err;
  }

  logger.info(
    { orgId, razorpaySubId: entity.id, via: pick.kind, planKey: entity.notes?.planKey ?? null },
    "billing/pull: paid subscription activated without a webhook",
  );
  return { kind: "activated", razorpaySubId: entity.id, planKey: entity.notes?.planKey ?? null };
}

/** The real Razorpay + database behind the pull. */
export function liveSyncDeps(): SyncDeps {
  return {
    isConfigured: isRazorpayConfigured,

    findSubscription: (orgId) =>
      db.subscription.findUnique({
        where:  { orgId },
        select: { orgId: true, razorpaySubId: true, status: true, pendingRazorpaySubId: true, pendingStartedAt: true },
      }),

    fetchRazorpaySubscription: async (id) => {
      try {
        const s = (await getRazorpay().subscriptions.fetch(id)) as unknown as Record<string, unknown>;
        return {
          id:            String(s.id),
          plan_id:       String(s.plan_id ?? ""),
          status:        String(s.status ?? ""),
          current_start: typeof s.current_start === "number" ? s.current_start : null,
          current_end:   typeof s.current_end === "number" ? s.current_end : null,
          customer_id:   typeof s.customer_id === "string" ? s.customer_id : undefined,
          notes:         (s.notes ?? {}) as Record<string, string | undefined>,
        };
      } catch (err) {
        logger.warn({ razorpaySubId: id, err: String(err) }, "billing/pull: Razorpay fetch failed");
        return null;
      }
    },

    claimEvent: async (eventId) => {
      try {
        await db.processedWebhookEvent.create({ data: { id: eventId, source: "razorpay-pull" } });
        return true;
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return false;
        throw err;
      }
    },

    releaseEvent: async (eventId) => {
      await db.processedWebhookEvent.delete({ where: { id: eventId } });
    },

    applyEvent: (payload, eventId) => handleSubscriptionEvent(payload, eventId),
  };
}
