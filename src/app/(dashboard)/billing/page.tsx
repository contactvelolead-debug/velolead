import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { getRazorpay, isRazorpayConfigured } from "@/lib/razorpay";
import { resolveBillingState } from "@/core/billing/billingScope";
import { PLAN_CATALOG, fmtPaise, type PlanKey } from "@/billing/plans";
import { CheckoutButton } from "./CheckoutButton";
import { CancelButton } from "./CancelButton";
import { getLeadUsage } from "@/core/billing/usage";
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

async function fetchPlanAmountPaise(planKey: PlanKey): Promise<number> {
  const plan   = PLAN_CATALOG[planKey];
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
      <CheckoutButton
        planKey={planKey}
        label={`${plan.name} ${plan.cycle}`}
        current={isCurrent}
        changePlan={hasCurrent && !isCurrent}
      />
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

  const subscription = await db.subscription.findUnique({
    where:  { orgId: billing.billingOrgId },
    select: { status: true, planKey: true, currentPeriodEnd: true, razorpaySubId: true },
  });

  const justSubscribed = searchParams?.subscribed === "1";
  const isActive  = subscription?.status === "ACTIVE";
  const invoices  = subscription?.razorpaySubId ? await fetchInvoices(subscription.razorpaySubId) : [];
  const usage     = await getLeadUsage(orgId);
  const usagePct  = usage.cap ? Math.min((usage.used / usage.cap) * 100, 100) : 0;

  // Resolve each plan's displayed price from the real Razorpay plan (fallback: catalog).
  const [starterMonthly, starterYearly, growthMonthly, growthYearly, teamMonthly, teamYearly] = await Promise.all([
    fetchPlanAmountPaise("starter_monthly"),
    fetchPlanAmountPaise("starter_yearly"),
    fetchPlanAmountPaise("growth_monthly"),
    fetchPlanAmountPaise("growth_yearly"),
    fetchPlanAmountPaise("team_monthly"),
    fetchPlanAmountPaise("team_yearly"),
  ]);

  // Agency goes self-serve only once its Razorpay plan exists — otherwise the
  // button would open a checkout that returns 503.
  const agencySelfServe = Boolean(PLAN_CATALOG.agency_monthly.razorpayPlanId());
  const agencyMonthly   = agencySelfServe
    ? await fetchPlanAmountPaise("agency_monthly")
    : PLAN_CATALOG.agency_monthly.amountPaise;

  return (
    <div className="space-y-5">
      <PageHeader title="Billing" subtitle="Manage your plan, payments, and invoices." />

      {justSubscribed && (
        <div className="flex items-center gap-2 px-4 py-3 bg-green-50 border border-green-200 rounded-xl text-sm font-semibold text-green-700">
          ✓ Payment received! Your subscription activates within a few seconds.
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
        <Card className="bg-blue-50 border-blue-200">
          <p className="text-sm text-blue-700">
            Choose a plan below to get started. New leads get a response in under 60 seconds.
          </p>
        </Card>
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
          <PlanCard planKey="starter_monthly" amountPaise={starterMonthly} currentPlanKey={subscription?.planKey ?? null} />
          <PlanCard planKey="growth_monthly"  amountPaise={growthMonthly}  currentPlanKey={subscription?.planKey ?? null} />
          <PlanCard planKey="team_monthly"    amountPaise={teamMonthly}    currentPlanKey={subscription?.planKey ?? null} />
        </div>
      </div>

      <div className="space-y-3">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
          Yearly plans <span className="text-valid normal-case tracking-normal font-semibold">— save 2 months</span>
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <PlanCard planKey="starter_yearly" amountPaise={starterYearly} currentPlanKey={subscription?.planKey ?? null} />
          <PlanCard planKey="growth_yearly"  amountPaise={growthYearly}  currentPlanKey={subscription?.planKey ?? null} />
          <PlanCard planKey="team_yearly"    amountPaise={teamYearly}    currentPlanKey={subscription?.planKey ?? null} />
        </div>
      </div>
      </>
      )}

      {/* Agency — self-serve the moment its Razorpay plan IDs are configured,
          contact-sales until then. Same code path for the first agency and the
          thousandth; only the env var changes. */}
      <div className="space-y-3">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">For builders &amp; agencies</p>
        <Card className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <p className="font-extrabold text-ink">
              {PLAN_CATALOG.agency_monthly.name}
              {agencySelfServe && (
                <span className="ml-2 font-bold text-brand">
                  {fmtPaise(agencyMonthly)}<span className="text-xs font-semibold text-gray-400">/mo</span>
                </span>
              )}
            </p>
            <ul className="mt-1.5 space-y-0.5">
              {PLAN_CATALOG.agency_monthly.features.map((f) => (
                <li key={f} className="text-sm text-gray-500">· {f}</li>
              ))}
            </ul>
          </div>
          {agencySelfServe ? (
            <div className="shrink-0">
              <CheckoutButton
                planKey="agency_monthly"
                label="Choose Agency"
                current={subscription?.planKey === "agency_monthly"}
                changePlan={Boolean(subscription)}
              />
            </div>
          ) : (
            <a
              href="mailto:sales@velolead.in?subject=Velolead%20Agency%20plan"
              className="shrink-0 inline-flex items-center justify-center min-h-[44px] px-5 rounded-lg bg-brand hover:bg-brand-dark text-white text-sm font-bold transition-colors"
            >
              Contact sales
            </a>
          )}
        </Card>
      </div>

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
