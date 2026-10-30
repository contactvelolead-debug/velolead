/**
 * Daily safety net: find subscriptions that are billing a customer at Razorpay
 * with nothing in our database pointing at them.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 * Every automated path is now careful — checkout parks a new subscription in
 * `pendingRazorpaySubId` and cancels nothing, and the cutover in the
 * subscription.activated webhook records any cancel it could not complete in
 * `orphanedRazorpaySubId` and escalates it. But "careful" is not "provable". A
 * subscription created by hand in the Razorpay dashboard, one left behind by an
 * older build, or one whose cancel failed and whose alert was missed, is money
 * leaving a customer's account that our own system cannot see.
 *
 * So this asks the only question that actually settles it, from the other side:
 * of everything Razorpay is charging for right now, is there anything we do not
 * recognise?
 *
 * READ-ONLY FOR ANYTHING THAT STOPS CHARGING A CUSTOMER. reconcileSubscriptions()
 * cancels nothing and writes nothing: deciding to stop charging a customer is not
 * a call a nightly sweep should make on its own, so every such finding is
 * escalated for a human.
 *
 * Activating something the customer has ALREADY PAID FOR is the opposite risk —
 * the harm is leaving a paying customer locked out — so after the read-only
 * report, activatePaidButInactive() asks syncSubscriptionFromRazorpay to activate
 * any subscription Razorpay says is paid but our row still is not. That path
 * only ever activates; it never cancels, halts or downgrades. The cancel side
 * stays exactly as it was: report only.
 *
 * Runs on the worker's daily cron under an advisory lock, like every other sweep.
 */
import { db } from "@/db/prisma";
import { getRazorpay, isRazorpayConfigured } from "@/lib/razorpay";
import { reportError } from "@/lib/reportError";
import { logger } from "@/lib/logger";
import { syncSubscriptionFromRazorpay, type SyncResult } from "@/core/billing/syncSubscriptionFromRazorpay";

/** How long an untouched checkout may sit in `pending` before we flag it. */
const STALE_PENDING_HOURS = 24;

/** Razorpay page size. A tenant this size will never approach one page. */
const PAGE_SIZE = 100;

/** Statuses Razorpay uses for a subscription that can still take money. */
const BILLABLE = new Set(["active", "authenticated", "pending", "halted"]);

export interface ReconcileDeps {
  /** Every subscription Razorpay currently considers billable. */
  listRazorpaySubscriptions(): Promise<Array<{ id: string; status: string; notes?: Record<string, unknown> }>>;
  /** Every subscription id this database knows about, in any column. */
  loadKnownIds(): Promise<{
    known:    Set<string>;
    orphaned: Array<{ orgId: string; orphanedRazorpaySubId: string }>;
    stalePending: Array<{ orgId: string; pendingRazorpaySubId: string; pendingStartedAt: Date }>;
  }>;
  report(err: Error, context: Record<string, unknown>): void;
  now?(): Date;
}

export interface ReconcileReport {
  checked:      number;
  unknown:      string[];
  orphaned:     string[];
  stalePending: string[];
}

/**
 * Compare Razorpay's billable subscriptions against ours and escalate anything
 * we cannot account for. Returns what it found so the caller (and a test) can
 * assert on it.
 */
export async function reconcileSubscriptions(deps: ReconcileDeps): Promise<ReconcileReport> {
  const now = deps.now?.() ?? new Date();
  const [remote, local] = await Promise.all([
    deps.listRazorpaySubscriptions(),
    deps.loadKnownIds(),
  ]);

  const billable = remote.filter((s) => BILLABLE.has(String(s.status).toLowerCase()));
  const unknown  = billable.filter((s) => !local.known.has(s.id));

  for (const sub of unknown) {
    deps.report(new Error("billing: Razorpay is charging for a subscription we do not know"), {
      razorpaySubId: sub.id,
      status:        sub.status,
      // notes carries the orgId we set at checkout, which is the fastest way to
      // find the customer this is being taken from.
      orgId:         sub.notes?.orgId ?? null,
      planKey:       sub.notes?.planKey ?? null,
      alert:  "unreconciled-razorpay-subscription",
      impact:
        "This subscription is billing a customer and no Subscription row references it. " +
        "Identify the org from notes.orgId and either adopt it or cancel it in the Razorpay dashboard.",
    });
  }

  for (const o of local.orphaned) {
    deps.report(new Error("billing: a replaced subscription was never cancelled"), {
      orgId:                 o.orgId,
      orphanedRazorpaySubId: o.orphanedRazorpaySubId,
      alert:  "orphaned-razorpay-subscription",
      impact:
        "This customer switched plans, the old subscription's cancel failed, and it is still " +
        "billing them alongside the new plan. Cancel it in the Razorpay dashboard, then clear " +
        "orphanedRazorpaySubId.",
    });
  }

  // An in-flight checkout that never completed. Harmless on its own — the
  // customer kept their old plan, which is the whole point — but a pile of them
  // means people are trying to pay and failing, which is worth knowing.
  const staleCutoff = new Date(now.getTime() - STALE_PENDING_HOURS * 3_600_000);
  const stale = local.stalePending.filter((p) => p.pendingStartedAt < staleCutoff);
  for (const p of stale) {
    deps.report(new Error("billing: a plan change was started and never completed"), {
      orgId:                p.orgId,
      pendingRazorpaySubId: p.pendingRazorpaySubId,
      startedAt:            p.pendingStartedAt.toISOString(),
      alert:  "abandoned-plan-change",
      impact:
        "The customer opened a plan change over 24h ago and never paid. They kept their existing " +
        "plan, so nothing is broken — but repeated occurrences mean checkout is failing for them.",
    });
  }

  return {
    checked:      billable.length,
    unknown:      unknown.map((s) => s.id),
    orphaned:     local.orphaned.map((o) => o.orphanedRazorpaySubId),
    stalePending: stale.map((p) => p.pendingRazorpaySubId),
  };
}

/** The real Razorpay + database behind the sweep. */
export function liveReconcileDeps(): ReconcileDeps {
  return {
    listRazorpaySubscriptions: async () => {
      const res = await getRazorpay().subscriptions.all({ count: PAGE_SIZE });
      const items = (res as unknown as { items?: Array<Record<string, unknown>> }).items ?? [];
      return items.map((s) => ({
        id:     String(s.id),
        status: String(s.status ?? ""),
        notes:  (s.notes ?? {}) as Record<string, unknown>,
      }));
    },

    loadKnownIds: async () => {
      const rows = await db.subscription.findMany({
        select: {
          orgId: true, razorpaySubId: true,
          pendingRazorpaySubId: true, pendingStartedAt: true,
          orphanedRazorpaySubId: true,
        },
      });
      const known = new Set<string>();
      const orphaned: Array<{ orgId: string; orphanedRazorpaySubId: string }> = [];
      const stalePending: Array<{ orgId: string; pendingRazorpaySubId: string; pendingStartedAt: Date }> = [];

      for (const r of rows) {
        if (r.razorpaySubId) known.add(r.razorpaySubId);
        if (r.pendingRazorpaySubId) {
          known.add(r.pendingRazorpaySubId);
          if (r.pendingStartedAt) {
            stalePending.push({
              orgId: r.orgId,
              pendingRazorpaySubId: r.pendingRazorpaySubId,
              pendingStartedAt: r.pendingStartedAt,
            });
          }
        }
        // An orphan IS known to us — that is the point of recording it — so it
        // counts as known and is reported through its own channel instead.
        if (r.orphanedRazorpaySubId) {
          known.add(r.orphanedRazorpaySubId);
          orphaned.push({ orgId: r.orgId, orphanedRazorpaySubId: r.orphanedRazorpaySubId });
        }
      }
      return { known, orphaned, stalePending };
    },

    report: (err, context) => reportError(err, context),
  };
}

// ── Activation catch-up (the only part of this sweep that writes) ───────────

export interface ActivateDeps {
  /** Orgs whose payment is not yet reflected: a CREATED row, or a pending switch. */
  listCandidateOrgIds(): Promise<string[]>;
  /** syncSubscriptionFromRazorpay, injected. Activates only what Razorpay says is paid. */
  sync(orgId: string): Promise<SyncResult>;
  report(err: Error, context: Record<string, unknown>): void;
}

/**
 * For every org whose payment may not have reached us, ask Razorpay and activate
 * what it says is paid. One org's failure is reported and never stops the sweep.
 * Returns the org ids it activated.
 */
export async function activatePaidButInactive(deps: ActivateDeps): Promise<string[]> {
  const activated: string[] = [];
  for (const orgId of await deps.listCandidateOrgIds()) {
    try {
      const r = await deps.sync(orgId);
      if (r.kind === "activated") {
        activated.push(orgId);
        // Worth knowing even though it is now fixed: it means the webhook did not
        // deliver, and the customer was locked out until this sweep.
        deps.report(new Error("billing: a paid subscription was activated by the nightly pull, not the webhook"), {
          orgId,
          razorpaySubId: r.razorpaySubId,
          alert:  "activated-without-webhook",
          impact: "The customer paid but the webhook never activated them. Check the Razorpay webhook registration and RAZORPAY_WEBHOOK_SECRET.",
        });
      }
    } catch (err) {
      deps.report(err instanceof Error ? err : new Error(String(err)), {
        orgId, alert: "billing-pull-failed", impact: "Could not check this org's payment with Razorpay; tomorrow's sweep retries.",
      });
    }
  }
  return activated;
}

/** The real database + pull behind the catch-up. */
export function liveActivateDeps(): ActivateDeps {
  return {
    listCandidateOrgIds: async () => {
      const rows = await db.subscription.findMany({
        where:  { OR: [{ status: "CREATED" }, { pendingRazorpaySubId: { not: null } }] },
        select: { orgId: true },
      });
      return rows.map((r) => r.orgId);
    },
    sync:   (orgId) => syncSubscriptionFromRazorpay(orgId),
    report: (err, context) => reportError(err, context),
  };
}

/** Worker entry point. No-ops cleanly when billing is not configured. */
export async function runSubscriptionReconciliation(): Promise<void> {
  if (!isRazorpayConfigured()) {
    logger.info({}, "reconcileSubscriptions: Razorpay not configured — skipping");
    return;
  }
  // 1. Read-only report first — unchanged.
  const report = await reconcileSubscriptions(liveReconcileDeps());
  // 2. Then activate anything already paid for. Activate-only; see the header.
  const activated = await activatePaidButInactive(liveActivateDeps());
  logger.info(
    {
      checked:      report.checked,
      unknown:      report.unknown.length,
      orphaned:     report.orphaned.length,
      stalePending: report.stalePending.length,
      activated:    activated.length,
    },
    "reconcileSubscriptions: sweep complete",
  );
}
