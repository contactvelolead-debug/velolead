import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { getRazorpay, isRazorpayConfigured } from "@/lib/razorpay";
import { resolveBillingState } from "@/core/billing/billingScope";
import {
  PLAN_CATALOG, fmtPaise, INDIVIDUAL_MONTHLY_KEYS, AGENCY_MONTHLY_KEYS, type PlanKey,
} from "@/billing/plans";
import { CheckoutButton } from "./CheckoutButton";
import { CancelButton } from "./CancelButton";
import { getLeadUsage } from "@/core/billing/usage";
import { syncSubscriptionFromRazorpay, type SyncResult } from "@/core/billing/syncSubscriptionFromRazorpay";
import { subscribedNotice } from "@/core/billing/subscribedNotice";
import { reportError } from "@/lib/reportError";
import { cn } from "@/lib/cn";
import { PageHeader, Card, Badge, Table } from "@/components/ui";
import type { BadgeVariant } from "@/components/ui";
import type { SubscriptionStatus } from "@prisma/client";

export const dynamic = "force-dynamic";

// ── status → badge ────────────────────────────────────────────────────────────

const STATUS_BADGE: Record<SubscriptionStatus, { label: string; variant: BadgeVariant }> = {
  CREATED:   { label: "Payment pending", variant: "pending-pay" },
  ACTIVE:    { label: "Active",          variant: "active" },
  HALTED:    { label: "Payment failed",  variant: "halted" },
  CANCELLED: { label: "Cancelled",       variant: "cancelled" },
  COMPLETED: { label: "Completed",       variant: "neutral" },
  EXPIRED:   { label: "Expired",         variant: "halted" },
};

// ── live invoice fetch via existing Razorpay client ────────────────────────────

interface InvoiceRow { id: string; date: string; amount: string; status: string; url: string | null }

async function fetchInvoices(subId: string): Promise<InvoiceRow[]> {
  if (!isRazorpayConfigured()) return [];
  try {
    const res = await getRazorpay().invoices.all({ subscription_id: subId, count: 12 });
    const items = (res as unknown as { items: Array<Record<string, unknown>> }).items ?? [];
    return items.map((inv) => ({
      id:     String(inv.id),
      date:   inv.paid_at
        ? new Date(Number(inv.paid_at) * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
        : inv.created_at
        ? new Date(Number(inv.created_at) * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
        : "—",
      amount: typeof inv.amount === "number" ? fmtPaise(inv.amount) : "—",
      status: String(inv.status ?? "—"),
      url:    typeof inv.short_url === "string" ? inv.short_url : null,
    }));
  } catch {
    return []; // test mode / no invoices / API error — degrade gracefully
  }
}

// ── live plan price fetch via existing Razorpay client ──────────────────────────
// Source the displayed price from the ACTUAL Razorpay plan so the UI can never
// silently differ from what the customer is charged. Falls back to the static
// catalog amount if Razorpay is unconfigured or the fetch fails.

async function fetchPlanAmountPaise(planKey: PlanKey): Promise<number | null> {
  const plan = PLAN_CATALOG[planKey];
  // null, not 0. An earlier guard returned 0 to avoid a TypeError taking the whole
  // billing page down — but a plan card reading "₹0" is worse than a missing one:
  // somebody clicks it expecting free. Callers drop the card instead.
  if (!plan) return null;
  const planId = plan.razorpayPlanId();
  if (!planId || !isRazorpayConfigured()) return plan.amountPaise;
  try {
    const rzp    = await getRazorpay().plans.fetch(planId);
    const amount = (rzp as unknown as { item?: { amount?: number } }).item?.amount;
    return typeof amount === "number" ? amount : plan.amountPaise;
  } catch {
    return plan.amountPaise; // test mode / API error — degrade to catalog price
  }
}

// ── plan card ─────────────────────────────────────────────────────────────────

function PlanCard({ planKey, amountPaise, currentPlanKey }: { planKey: PlanKey; amountPaise: number; currentPlanKey: string | null }) {
  const plan = PLAN_CATALOG[planKey];
  const isCurrent  = currentPlanKey === planKey;
  const hasCurrent = currentPlanKey !== null;
  // Same rule as the agency ladder: a tier whose Razorpay plan has not been
  // created yet cannot be bought. Plan ids are added one at a time, so without
  // this Growth, Scale and every yearly card showed a live "Choose" button that
  // answered with a 503 — an error on the one button that takes money.
  const purchasable = Boolean(plan.razorpayPlanId());

  return (
    <Card className={isCurrent ? "ring-2 ring-brand space-y-3" : "space-y-3"}>
      <div>
        <p className="font-extrabold text-ink">{plan.name}</p>
        <p className="text-xs text-gray-400 capitalize">{plan.cycle}</p>
      </div>
      <p className="text-2xl font-extrabold text-ink">
        {fmtPaise(amountPaise)}
        <span className="text-sm font-normal text-gray-400">/{plan.cycle === "monthly" ? "mo" : "yr"}</span>
      </p>
      <ul className="space-y-1.5">
        {plan.features.map((f) => (
          <li key={f} className="flex items-start gap-2 text-xs text-gray-600">
            <span className="text-valid shrink-0">✓</span>{f}
          </li>
        ))}
      </ul>
      {purchasable || isCurrent ? (
        <CheckoutButton
          planKey={planKey}
          label={`${plan.name} ${plan.cycle}`}
          current={isCurrent}
          changePlan={hasCurrent && !isCurrent}
        />
      ) : (
        <a
          href={`mailto:sales@velolead.in?subject=Velolead%20${encodeURIComponent(`${plan.name} ${plan.cycle}`)}`}
          className="inline-flex items-center justify-center w-full min-h-[40px] px-4 rounded-lg bg-white border border-border text-ink text-sm font-bold hover:bg-canvas transition-colors"
        >
          Talk to us
        </a>
      )}
    </Card>
  );
}

// ── page ──────────────────────────────────────────────────────────────────────

export default async function BillingPage({
  searchParams,
}: {
  searchParams?: { subscribed?: string };
}) {
  const { orgId } = await requireOrg();

  // A client org managed by an agency is billed by that agency — read the plan
  // from the PAYING org so it sees the real state instead of "no plan". A solo
  // customer resolves to itself, so this is the same lookup as before.
  const billing = await resolveBillingState(orgId);

  // An org with no subscription whose trial date has passed. `allowed` is false
  // for both of these and for a never-started org, so the date is what separates
  // "your week ran out" from "you have not begun".
  const trialExpired =
    !billing.allowed &&
    Boolean(billing.trialEndsAt) &&
    billing.trialEndsAt!.getTime() <= Date.now();

  const justSubscribed = searchParams?.subscribed === "1";

  // The customer has just paid and is looking at this page. Don't wait for a
  // webhook that may never come (or not yet): ask Razorpay, and activate what it
  // says is paid — BEFORE reading the row below, so this render shows the result.
  // Only the paying org: a client billed by its agency has nothing to activate.
  // Never allowed to break the page — on any failure the notice says "activating"
  // and offers a refresh, which simply runs the pull again.
  let pull: SyncResult | null = null;
  if (justSubscribed && !billing.inherited) {
    try {
      pull = await syncSubscriptionFromRazorpay(billing.billingOrgId);
    } catch (err) {
      reportError(err, { page: "billing", orgId: billing.billingOrgId, alert: "billing-pull-failed" });
    }
  }

  const subscription = await db.subscription.findUnique({
    where:  { orgId: billing.billingOrgId },
    select: { status: true, planKey: true, currentPeriodEnd: true, razorpaySubId: true },
  });

  const isActive  = subscription?.status === "ACTIVE";
  const notice    = justSubscribed && !billing.inherited ? subscribedNotice(pull, isActive) : null;
  const invoices  = subscription?.razorpaySubId ? await fetchInvoices(subscription.razorpaySubId) : [];
  const usage     = await getLeadUsage(orgId);
  const usagePct  = usage.cap ? Math.min((usage.used / usage.cap) * 100, 100) : 0;

  // Prices come from the ladder itself, not a hardcoded list: adding a tier to
  // planTiers.ts puts it on this page with no edit here. Each price is resolved
  // from the real Razorpay plan where one exists, falling back to the catalog.
  const individualKeys = INDIVIDUAL_MONTHLY_KEYS;
  const monthlyPrices  = await Promise.all(individualKeys.map(fetchPlanAmountPaise));
  const yearlyKeys     = individualKeys.map((k) => k.replace(/_monthly$/, "_yearly"));
  const yearlyPrices   = await Promise.all(yearlyKeys.map(fetchPlanAmountPaise));

  // Every agency tier, priced. An agency with 8 client businesses needs to SEE
  // the 10-slot tier — showing only the smallest is what sends them to email.
  // Each tier goes self-serve independently, the moment its own Razorpay plan
  // exists; the rest stay contact-sales rather than opening a checkout that 503s.
  const agencyTiers = await Promise.all(
    AGENCY_MONTHLY_KEYS.map(async (key) => {
      const plan      = PLAN_CATALOG[key];
      const selfServe = Boolean(plan.razorpayPlanId());
      return {
        plan,
        selfServe,
        amountPaise: (selfServe ? await fetchPlanAmountPaise(key) : plan.amountPaise) ?? plan.amountPaise,
      };
    }),
  );

  return (
    <div className="space-y-5">
      <PageHeader title="Billing" subtitle="Manage your plan, payments, and invoices." />

      {/* What the pull actually found — not a promise that activation will happen. */}
      {notice && (
        <div
          className={cn(
            "flex items-center justify-between gap-3 px-4 py-3 rounded-xl text-sm font-semibold border",
            notice.tone === "success" && "bg-green-50 border-green-200 text-green-700",
            notice.tone === "pending" && "bg-amber-50 border-amber-200 text-amber-800",
            notice.tone === "problem" && "bg-red-50 border-red-200 text-red-700",
          )}
        >
          <span>{notice.text}</span>
          {notice.showRefresh && (
            // A plain link back to the same URL: the server re-runs the pull.
            <a href="/billing?subscribed=1" className="shrink-0 underline">Refresh</a>
          )}
        </div>
      )}

      {/* Managed client org — billing lives with the agency, so no plan picker
          here. Without this the client would see "choose a plan" and could open
          a second, duplicate subscription for a business already being paid for. */}
      {billing.inherited && (
        <Card className="bg-blue-50 border-blue-200 space-y-1.5">
          <p className="font-semibold text-sm text-blue-900">Billed by your agency</p>
          <p className="text-sm text-blue-800 leading-relaxed">
            This business is managed by an agency, and its plan, invoices and lead
            allowance are handled on the agency&apos;s account. Nothing to pay here.
          </p>
        </Card>
      )}

      {/* Current subscription */}
      {subscription ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-sm text-ink">Current plan</p>
            <Badge variant={STATUS_BADGE[subscription.status].variant}>
              {STATUS_BADGE[subscription.status].label}
            </Badge>
          </div>
          <p className="text-sm text-ink">
            {PLAN_CATALOG[subscription.planKey as PlanKey]?.name ?? subscription.planKey}
            {" · "}
            <span className="capitalize text-gray-500">{PLAN_CATALOG[subscription.planKey as PlanKey]?.cycle}</span>
          </p>
          {subscription.currentPeriodEnd && (
            <p className="text-xs text-gray-400">
              {isActive ? "Renews" : "Ends"}{" "}
              {new Date(subscription.currentPeriodEnd).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}
            </p>
          )}

          {/* Monthly lead usage */}
          {usage.cap !== null ? (
            <div className="space-y-1 pt-1">
              <div className="flex justify-between text-xs">
                <span className="text-gray-500">Leads this month</span>
                <span className={usage.overLimit ? "text-warm font-semibold" : "text-gray-500"}>
                  {usage.used} / {usage.cap}
                </span>
              </div>
              <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                <div className={cn("h-full rounded-full transition-all", usage.overLimit ? "bg-warm" : "bg-brand")} style={{ width: `${usagePct}%` }} />
              </div>
              {usage.overLimit && (
                <p className="text-xs text-warm">
                  Over your monthly limit — auto-responses are paused (leads are still saved). Upgrade to resume.
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-gray-400">Leads this month: {usage.used}</p>
          )}

          {subscription.status === "HALTED" && (
            <div className="px-3 py-2 bg-red-50 rounded-lg text-xs text-red-700">
              ⚠ Your last payment failed. Re-subscribe below or email{" "}
              <a href="mailto:support@velolead.in" className="underline">support@velolead.in</a>.
            </div>
          )}
          {subscription.status === "CREATED" && (
            <div className="px-3 py-2 bg-amber-50 rounded-lg text-xs text-amber-800">
              ⏳ Payment processing — refresh in a few seconds.
            </div>
          )}

          {/* Only the paying org may cancel — a managed client must never be able
              to cancel the agency's subscription for every other client too. */}
          {isActive && !billing.inherited && (
            <div className="pt-2 border-t border-gray-50">
              <CancelButton />
            </div>
          )}
        </Card>
      ) : !billing.inherited ? (
        /* No subscription. Two very different people land here: someone still
           inside their free week, and someone whose week just ran out and who
           has been redirected off every other page. Telling them both to
           "choose a plan to get started" leaves the second one guessing why
           their dashboard disappeared. */
        trialExpired ? (
          <Card className="bg-amber-50 border-amber-200 space-y-2">
            <p className="text-sm font-semibold text-amber-900">
              Your 7-day free trial has ended
            </p>
            <p className="text-sm text-amber-800 leading-relaxed">
              Your leads and conversations are all still here, and nothing has been
              deleted. New leads are still being captured — but until you choose a
              plan they are not being answered automatically.
            </p>
            <p className="text-sm text-amber-800">
              Pick a plan below to switch responses back on.
            </p>
          </Card>
        ) : (
          <Card className="bg-blue-50 border-blue-200">
            <p className="text-sm text-blue-700">
              Choose a plan below to get started. New leads get a response in under 60 seconds.
            </p>
          </Card>
        )
      ) : null}

      {/* Invoice history */}
      {subscription && (
        <div>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Invoice history</p>
          <Table
            columns={[
              { key: "date",   label: "Date" },
              { key: "amount", label: "Amount", align: "right" },
              {
                key: "status", label: "Status",
                render: (r) => <Badge variant={r.status === "paid" ? "active" : "neutral"}>{String(r.status)}</Badge>,
              },
              {
                key: "url", label: "", align: "right",
                render: (r) => r.url
                  ? <a href={String(r.url)} target="_blank" rel="noopener noreferrer" className="text-brand text-sm hover:underline">View →</a>
                  : <span className="text-gray-300">—</span>,
              },
            ]}
            rows={invoices as unknown as Record<string, unknown>[]}
            emptyIcon="🧾"
            emptyLabel="No invoices yet — they appear here after your first payment."
          />
        </div>
      )}

      {/* Agency ladder — priced per client business, so an agency picks the tier
          that matches its book instead of being told to email us. */}
      <div className="space-y-3">
        <div>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">For agencies</p>
          <p className="text-sm text-gray-500 mt-1">
            Priced per client business, and the rate per business falls as you grow. Leads are
            pooled, so a busy client draws on a quiet one&rsquo;s headroom.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {agencyTiers.map(({ plan, selfServe, amountPaise }) => {
            const isCurrent = subscription?.planKey === plan.key;
            const slots     = plan.entitlements.clientOrgs;
            const perClient = Math.round(amountPaise / 100 / slots);
            return (
              <Card
                key={plan.key}
                className={
                  "flex flex-col gap-2 " + (isCurrent ? "border-brand ring-1 ring-brand/30" : "")
                }
              >
                <div>
                  <p className="font-extrabold text-ink">{plan.name}</p>
                  <p className="text-xs text-gray-400">
                    {slots} client businesses ·{" "}
                    {(plan.entitlements.leadCapPerMonth ?? 0).toLocaleString("en-IN")} leads pooled
                  </p>
                </div>
                <div>
                  <p className="text-xl font-extrabold text-brand leading-none">
                    {fmtPaise(amountPaise)}
                    <span className="text-xs font-semibold text-gray-400">/mo</span>
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    ≈ ₹{perClient.toLocaleString("en-IN")} per business
                  </p>
                </div>
                <div className="mt-auto pt-1">
                  {selfServe ? (
                    <CheckoutButton
                      planKey={plan.key}
                      label={`Choose ${plan.name}`}
                      current={isCurrent}
                      changePlan={Boolean(subscription)}
                    />
                  ) : (
                    <a
                      href={`mailto:sales@velolead.in?subject=Velolead%20${encodeURIComponent(plan.name)}`}
                      className="inline-flex items-center justify-center w-full min-h-[40px] px-4 rounded-lg bg-white border border-border text-ink text-sm font-bold hover:bg-canvas transition-colors"
                    >
                      Talk to us
                    </a>
                  )}
                </div>
              </Card>
            );
          })}
        </div>

        <p className="text-xs text-gray-400">
          More than {AGENCY_MONTHLY_KEYS.length
            ? PLAN_CATALOG[AGENCY_MONTHLY_KEYS[AGENCY_MONTHLY_KEYS.length - 1]].entitlements.clientOrgs
            : 0}{" "}
          businesses?{" "}
          <a href="mailto:sales@velolead.in" className="text-gray-500 hover:underline">
            Tell us your number
          </a>{" "}
          and we will price it.
        </p>
      </div>

      {/* Plans — labelled change-plan when already subscribed. Hidden entirely for
          a managed client org: its plan belongs to the agency, and letting it
          check out would open a second subscription for the same business. */}
      {!billing.inherited && (
      <>
      <div className="space-y-3">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
          {subscription ? "Change plan — monthly" : "Monthly plans"}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {individualKeys.map((k, i) => monthlyPrices[i] === null ? null : (
            <PlanCard key={k} planKey={k} amountPaise={monthlyPrices[i]!} currentPlanKey={subscription?.planKey ?? null} />
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
          Yearly plans <span className="text-valid normal-case tracking-normal font-semibold">— save 2 months</span>
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {yearlyKeys.map((k, i) => yearlyPrices[i] === null ? null : (
            <PlanCard key={k} planKey={k} amountPaise={yearlyPrices[i]!} currentPlanKey={subscription?.planKey ?? null} />
          ))}
        </div>
      </div>
      </>
      )}


      {/* Set the expectation where the price is decided, not after the first
          Gupshup invoice. A customer who discovers a second bill later assumes it
          was concealed; one who was told up front reads it as ordinary. */}
      <Card className="bg-canvas">
        <p className="text-sm font-bold text-ink">What your plan covers — and what it doesn&rsquo;t</p>
        <p className="text-xs text-gray-600 leading-relaxed mt-1.5">
          Your plan covers everything Velolead does: answering every lead in under a minute,
          qualifying them, booking times, alerting you, and the dashboard.
        </p>
        <p className="text-xs text-gray-600 leading-relaxed mt-2">
          <b className="text-ink">WhatsApp message charges are billed separately by Gupshup</b>,
          from your own account — Meta&rsquo;s published rate is about ₹0.14 a message including
          GST. Plain replies inside 24 hours of a lead messaging you are free for the first 1,000
          a month on each number, then charged; template messages are charged even then. Gupshup
          may add its own fee. Expect roughly
          ₹100–200 a month at 100 leads. <b className="text-ink">We add no markup.</b>
        </p>
        <p className="text-xs text-gray-500 leading-relaxed mt-2">
          The WhatsApp account stays in your name, so your number and your message history are
          yours to keep.
        </p>
      </Card>

      <p className="text-center text-xs text-gray-400">
        Need help? Email <a href="mailto:support@velolead.in" className="text-gray-500 hover:underline">support@velolead.in</a>
        {" · "}
        <a href="/terms" className="text-gray-500 hover:underline">Terms</a>
        {" · "}
        <a href="/privacy" className="text-gray-500 hover:underline">Privacy</a>
      </p>
    </div>
  );
}
