import Link from "next/link";
import { requireAgencyAccess } from "@/auth/requireAgencyAccess";
import { getOrgStats } from "@/core/analytics/orgStats";
import { makeReportToken } from "@/lib/reportToken";
import { env } from "@/lib/env";
import { StatCard, Card } from "@/components/ui";
import { CopyLink } from "@/app/(dashboard)/analytics/CopyLink";
import { cn } from "@/lib/cn";

export const dynamic = "force-dynamic";

function fmtSec(sec: number | null): string {
  if (sec === null) return "—";
  if (sec < 60) return `${Math.round(sec)}s`;
  return `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
}
function fmtPct(rate: number): string { return `${Math.round(rate * 100)}%`; }
function currentMonth(): string { return new Date().toISOString().slice(0, 7); }
function isValidMonth(m?: string): m is string { return typeof m === "string" && /^\d{4}-\d{2}$/.test(m); }
function monthRange(month: string): { from: Date; to: Date } {
  const from = new Date(`${month}-01T00:00:00.000Z`);
  const to = new Date(from); to.setUTCMonth(to.getUTCMonth() + 1); to.setUTCMilliseconds(-1);
  return { from, to };
}
function shiftMonth(month: string, d: number): string {
  const x = new Date(`${month}-15`); x.setUTCMonth(x.getUTCMonth() + d);
  return x.toISOString().slice(0, 7);
}
function monthLabel(month: string): string {
  return new Date(`${month}-15`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

const SCORE = {
  HOT:  "bg-red-50 text-red-700",
  WARM: "bg-amber-50 text-amber-700",
  COLD: "bg-blue-50 text-blue-700",
} as const;

export default async function ClientAnalyticsPage({
  params,
  searchParams,
}: {
  params: { orgId: string };
  searchParams?: { month?: string };
}) {
  const { clientOrgId, clientOrg } = await requireAgencyAccess(params.orgId);

  const month = isValidMonth(searchParams?.month) ? searchParams!.month! : currentMonth();
  const { from, to } = monthRange(month);
  const stats = await getOrgStats(clientOrgId, from, to);

  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const isCurrent = month === currentMonth();
  const base = `/agency/client/${params.orgId}/analytics`;

  // Client report — token encodes the CLIENT orgId, so the public report shows their data
  const reportUrl = `${env.NEXT_PUBLIC_APP_URL}/report/${makeReportToken(clientOrgId, month)}`;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-ink truncate">{clientOrg.name} — Analytics</h2>
        <div className="flex items-center gap-2 shrink-0">
          <Link href={`${base}?month=${prev}`} className="px-2.5 py-1.5 bg-white border border-border rounded-lg text-sm text-gray-600 hover:bg-canvas transition-colors">←</Link>
          <span className="text-sm font-semibold text-ink min-w-[100px] text-center">{monthLabel(month)}</span>
          {!isCurrent && (
            <Link href={`${base}?month=${next}`} className="px-2.5 py-1.5 bg-white border border-border rounded-lg text-sm text-gray-600 hover:bg-canvas transition-colors">→</Link>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard value={String(stats.leadCount)}       label="Leads" />
        <StatCard value={fmtSec(stats.avgResponseSec)}  label="Avg response" />
        <StatCard value={fmtPct(stats.replyRate)}       label="Reply rate" />
        <StatCard value={String(stats.convertedCount)}  label="Converted" />
      </div>

      {/* Score breakdown */}
      <div className="grid grid-cols-3 gap-3">
        {(["HOT", "WARM", "COLD"] as const).map((k) => (
          <div key={k} className={cn("rounded-xl p-4 text-center", SCORE[k])}>
            <div className="text-xl font-extrabold leading-none">{stats.byScore[k]}</div>
            <div className="text-xs font-bold mt-1.5">{k}</div>
          </div>
        ))}
      </div>

      {/* Client report link */}
      <Card className="bg-canvas space-y-2">
        <p className="text-sm font-semibold text-ink">Share {clientOrg.name}&apos;s report</p>
        <p className="text-xs text-gray-500">A public, login-free monthly report for this client.</p>
        <CopyLink url={reportUrl} />
        <a href={reportUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-xs text-brand hover:underline">
          Preview report →
        </a>
      </Card>
    </div>
  );
}
