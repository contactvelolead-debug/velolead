import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { getOrgStats } from "@/core/analytics/orgStats";
import { makeReportToken } from "@/lib/reportToken";
import { env } from "@/lib/env";
import { CopyLink } from "./CopyLink";
import { PageHeader, Card, StatCard, Table, Badge } from "@/components/ui";
import { cn } from "@/lib/cn";

export const dynamic = "force-dynamic";

// ── helpers ───────────────────────────────────────────────────────────────────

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
function fmtSec(sec: number | null): string {
  if (sec === null) return "—";
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}
function fmtPct(rate: number): string { return `${Math.round(rate * 100)}%`; }

const SCORE = {
  HOT:  { label: "HOT",  bar: "bg-hot"  },
  WARM: { label: "WARM", bar: "bg-warm" },
  COLD: { label: "COLD", bar: "bg-cold" },
} as const;

// ── page ──────────────────────────────────────────────────────────────────────

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams?: { month?: string };
}) {
  const { orgId } = await requireOrg();

  const month = isValidMonth(searchParams?.month) ? searchParams!.month! : currentMonth();
  const { from, to } = monthRange(month);
  const stats = await getOrgStats(orgId, from, to);

  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const isCurrent = month === currentMonth();

  const reportUrl = `${env.NEXT_PUBLIC_APP_URL}/report/${makeReportToken(orgId, month)}`;
  const scored = stats.byScore.HOT + stats.byScore.WARM + stats.byScore.COLD;

  return (
    <div className="space-y-5">
      {/* Header + month selector */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-ink">Analytics</h1>
        <div className="flex items-center gap-2">
          <Link href={`/analytics?month=${prev}`} className="px-2.5 py-1.5 bg-white border border-border rounded-lg text-sm text-gray-600 hover:bg-canvas transition-colors">←</Link>
          <span className="text-sm font-semibold text-ink min-w-[110px] text-center">{monthLabel(month)}</span>
          {!isCurrent && (
            <Link href={`/analytics?month=${next}`} className="px-2.5 py-1.5 bg-white border border-border rounded-lg text-sm text-gray-600 hover:bg-canvas transition-colors">→</Link>
          )}
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <StatCard value={String(stats.leadCount)}            label="Leads" />
        <StatCard value={fmtSec(stats.avgResponseSec)}       label="Avg response" />
        <StatCard value={fmtSec(stats.medianResponseSec)}    label="Median response" />
        <StatCard value={fmtPct(stats.replyRate)}            label="Reply rate" />
        <StatCard value={String(stats.convertedCount)}       label="Converted" />
        <StatCard value={String(stats.disqualifiedCount)}    label="Disqualified" />
      </div>

      {/* Lead quality bars */}
      {scored > 0 && (
        <div>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Lead quality</p>
          <Card className="space-y-3">
            {(["HOT", "WARM", "COLD"] as const).map((k) => {
              const count = stats.byScore[k];
              if (count === 0) return null;
              const pct = stats.leadCount > 0 ? (count / stats.leadCount) * 100 : 0;
              return (
                <div key={k} className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className="font-semibold text-ink">{SCORE[k].label}</span>
                    <span className="text-gray-400">{count} ({Math.round(pct)}%)</span>
                  </div>
                  <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div className={cn("h-full rounded-full transition-all", SCORE[k].bar)} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </Card>
        </div>
      )}

      {/* By source */}
      {stats.bySource.length > 0 && (
        <div>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">By source</p>
          <Table
            columns={[
              { key: "name", label: "Source", render: (r) => (
                <div><div className="font-semibold text-ink">{String(r.name)}</div><div className="text-xs text-gray-400">{String(r.type)}</div></div>
              ) },
              { key: "count", label: "Leads", align: "right", render: (r) => <span className="font-bold">{String(r.count)}</span> },
            ]}
            rows={stats.bySource as unknown as Record<string, unknown>[]}
          />
        </div>
      )}

      {/* Pipeline status */}
      <div>
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Pipeline status</p>
        <Table
          columns={[
            { key: "status", label: "Status", render: (r) => <Badge variant="neutral">{String(r.status)}</Badge> },
            { key: "count",  label: "Count", align: "right", render: (r) => <span className="font-bold">{String(r.count)}</span> },
          ]}
          rows={Object.entries(stats.byStatus).sort((a, b) => b[1] - a[1]).map(([status, count]) => ({ status, count }))}
          emptyLabel="No leads this period"
        />
      </div>

      {/* Shareable report */}
      <Card className="bg-canvas space-y-2">
        <p className="text-sm font-semibold text-ink">Share this report</p>
        <p className="text-xs text-gray-500">Send to your team or investors — no login required.</p>
        <CopyLink url={reportUrl} />
        <a href={reportUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-xs text-brand hover:underline">
          Preview report →
        </a>
      </Card>
    </div>
  );
}
