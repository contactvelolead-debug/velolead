import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { getClientUsage } from "@/core/billing/usage";
import { ACTIVE_CLIENT } from "@/core/org/clientLifecycle";
import { NewClientForm } from "./NewClientForm";
import { PageHeader, Card, StatCard, EmptyState, Badge } from "@/components/ui";
import { cn } from "@/lib/cn";
import {
  currentIstMonth, istMonthRange, shiftIstMonth,
  isValidMonth as isValidIstMonth,
} from "@/core/analytics/istMonth";

export const dynamic = "force-dynamic";

function fmtSec(sec: number | null): string {
  if (sec === null) return "—";
  if (sec < 60) return `${Math.round(sec)}s`;
  return `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
}
function fmtPct(rate: number): string { return `${Math.round(rate * 100)}%`; }

function currentMonth(): string {
  // Delegates: analytics months must match the month billing counts a lead in.
  return currentIstMonth();
}
function monthRange(month: string): { from: Date; to: Date } {
  return istMonthRange(month);
}

export default async function AgencyPage() {
  const { orgId } = await requireOrg();

  const agencyOrg = await db.organization.findUnique({
    where:  { id: orgId },
    select: { type: true },
  });

  // Upgrade prompt for orgs without an agency entitlement. Driven by the PLAN,
  // not by a hand-set Organization.type — so an agency that subscribes is live
  // immediately, with no human in the loop.
  const clientSlots = await getClientUsage(orgId);
  if (agencyOrg?.type !== "AGENCY" || !clientSlots.enabled) {
    return (
      <div className="space-y-4">
        <PageHeader title="Agency mode" subtitle="Manage multiple client businesses from one login." />
        <Card className="bg-blue-50 border-blue-200 space-y-3">
          <p className="font-semibold text-ink">One login, many isolated dashboards</p>
          <p className="text-sm text-gray-600 leading-relaxed">
            Agency mode runs separate, fully isolated dashboards for each client — their leads,
            analytics, and settings never mix with each other or with yours. One plan and one
            pooled lead allowance covers every client you manage.
          </p>
          <Link
            href="/billing"
            className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-lg bg-brand hover:bg-brand-dark text-white text-sm font-bold transition-colors w-fit"
          >
            See the Agency plan →
          </Link>
        </Card>
      </div>
    );
  }

  // Clients + per-client stats for the current month (reuses getOrgStats)
  const month = currentMonth();
  const { from, to } = monthRange(month);

  // Archived clients are gone from here by design — the slot is free and the
  // agency has said they are no longer a client. Their leads are still in the
  // database, they simply stop appearing as something to manage.
  const clients = await db.organization.findMany({
    where:   { agencyId: orgId, ...ACTIVE_CLIENT },
    select:  { id: true, name: true, language: true },
    orderBy: { name: "asc" },
  });

  // ── Batched stats (replaces N× getOrgStats — 2 queries total) ─────────────
  const clientIds = clients.map((c) => c.id);
  type S = { leadCount: number; contacted: number; converted: number; respSum: number; respCount: number; replies: number };
  const statsByOrg = new Map<string, S>(
    clientIds.map((id) => [id, { leadCount: 0, contacted: 0, converted: 0, respSum: 0, respCount: 0, replies: 0 }]),
  );

  if (clientIds.length > 0) {
    const [leads, replyRows] = await Promise.all([
      db.lead.findMany({
        where:  { orgId: { in: clientIds }, createdAt: { gte: from, lte: to } },
        select: { orgId: true, status: true, firstResponseAt: true, createdAt: true },
      }),
      db.lead.groupBy({
        by:     ["orgId"],
        where:  { orgId: { in: clientIds }, createdAt: { gte: from, lte: to }, events: { some: { type: "REPLY_RECEIVED" } } },
        _count: { id: true },
      }),
    ]);

    for (const l of leads) {
      const s = statsByOrg.get(l.orgId);
      if (!s) continue;
      s.leadCount++;
      if (l.status === "CONVERTED") s.converted++;
      if (l.firstResponseAt) {
        s.contacted++;
        s.respSum += (l.firstResponseAt.getTime() - l.createdAt.getTime()) / 1000;
        s.respCount++;
      }
    }
    for (const r of replyRows) {
      const s = statsByOrg.get(r.orgId);
      if (s) s.replies = r._count.id;
    }
  }

  const orgAvgResponse = (s: S) => (s.respCount > 0 ? s.respSum / s.respCount : null);
  const orgReplyRate   = (s: S) => (s.contacted > 0 ? s.replies / s.contacted : 0);

  // ── Aggregate roll-up across all clients ──────────────────────────────────
  let aggLeads = 0, aggContacted = 0, aggReplies = 0, aggConverted = 0, aggRespSum = 0, aggRespCount = 0;
  statsByOrg.forEach((s) => {
    aggLeads += s.leadCount; aggContacted += s.contacted; aggReplies += s.replies;
    aggConverted += s.converted; aggRespSum += s.respSum; aggRespCount += s.respCount;
  });
  const aggAvgResponse = aggRespCount > 0 ? aggRespSum / aggRespCount : null;
  const aggReplyRate   = aggContacted > 0 ? aggReplies / aggContacted : 0;
  const aggConvRate    = aggLeads > 0 ? aggConverted / aggLeads : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Agency"
        subtitle={`${clients.length} client${clients.length !== 1 ? "s" : ""} · this month`}
      />

      {/* Aggregate roll-up — not just lead count */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard value={String(aggLeads)}           label="Leads" />
        <StatCard value={fmtSec(aggAvgResponse)}     label="Avg response" />
        <StatCard value={fmtPct(aggReplyRate)}       label="Reply rate" />
        <StatCard value={fmtPct(aggConvRate)}        label="Conversion" />
      </div>

      {/* Per-client list */}
      {clients.length === 0 ? (
        <EmptyState icon="🏢" title="No clients yet" description="Add your first client below to start managing their leads." />
      ) : (
        <div className="space-y-3">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Clients</p>
          {clients.map((c) => {
            const s = statsByOrg.get(c.id)!;
            return (
            <Link
              key={c.id}
              href={`/agency/client/${c.id}/leads`}
              className="block bg-white border border-border rounded-xl shadow-card p-4 hover:bg-canvas transition-colors"
            >
              <div className="flex items-start justify-between gap-3 mb-2">
                <div className="min-w-0">
                  <p className="font-semibold text-sm text-ink truncate">{c.name}</p>
                  <Badge variant="neutral" className="mt-1">{c.language}</Badge>
                </div>
                <span className="text-sm text-brand font-semibold shrink-0">View →</span>
              </div>
              {/* Inline per-client metrics */}
              <div className="grid grid-cols-4 gap-2 pt-2 border-t border-gray-50 text-center">
                <Mini label="Leads"    value={String(s.leadCount)} />
                <Mini label="Response" value={fmtSec(orgAvgResponse(s))} />
                <Mini label="Reply"    value={fmtPct(orgReplyRate(s))} />
                <Mini label="Won"      value={String(s.converted)} />
              </div>
            </Link>
            );
          })}
        </div>
      )}

      {/* Add client — gated on the plan's slot allowance */}
      <Card className="bg-canvas space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-ink">Add client</p>
          <span className={cn("text-xs font-semibold", clientSlots.full ? "text-warm" : "text-gray-400")}>
            {clientSlots.used} / {clientSlots.cap} slots used
          </span>
        </div>
        {clientSlots.full ? (
          <p className="text-xs text-warm leading-relaxed">
            You&apos;ve used every client slot on your plan. Email{" "}
            <a href="mailto:sales@velolead.in" className="underline">sales@velolead.in</a> to add more.
          </p>
        ) : (
          <NewClientForm />
        )}
      </Card>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="font-extrabold text-sm text-ink leading-none">{value}</div>
      <div className="text-[10px] text-gray-400 mt-1 uppercase tracking-wide font-semibold">{label}</div>
    </div>
  );
}
