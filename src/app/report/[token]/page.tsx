import { notFound } from "next/navigation";
import { verifyReportToken } from "@/lib/reportToken";
import { getOrgStats, type OrgStats } from "@/core/analytics/orgStats";
import { db } from "@/db/prisma";
import { PrintButton } from "../PrintButton";
import { StatCard, Card, Table, Badge } from "@/components/ui";
import { istMonthRange } from "@/core/analytics/istMonth";

export const dynamic = "force-dynamic";

// Token-protected, contains a client's private numbers — never index or follow.
export const metadata = {
  robots: { index: false, follow: false },
};

// ── helpers ───────────────────────────────────────────────────────────────────

function fmtSec(sec: number | null): string {
  if (sec === null) return "—";
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}
function fmtPct(rate: number): string { return `${Math.round(rate * 100)}%`; }
function monthLabel(month: string): string {
  return new Date(`${month}-15`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

// ── page ──────────────────────────────────────────────────────────────────────

export default async function ReportPage({ params }: { params: { token: string } }) {
  const parsed = verifyReportToken(params.token);
  if (!parsed) notFound();

  const { orgId, month } = parsed;
  // The SAME IST month boundaries the dashboard uses. This is the page an owner
  // forwards to their client or their boss, so a report that counted a different
  // month from the dashboard it was shared from is worse than no report at all.
  const { from, to } = istMonthRange(month);

  const [stats, org] = await Promise.all([
    getOrgStats(orgId, from, to),
    db.organization.findUnique({ where: { id: orgId }, select: { name: true } }),
  ]);
  if (!org) notFound();

  const label = monthLabel(month);

  return (
    <>
      <style>{`@media print { .no-print { display: none !important } body { background: #fff !important } }`}</style>

      <div className="min-h-screen bg-canvas font-sans text-ink">
        <div className="max-w-2xl mx-auto px-4 py-10 space-y-6">

          {/* Header */}
          <div className="border-b-2 border-ink pb-4">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-[0.15em]">Velolead · Monthly report</p>
            <h1 className="text-2xl font-extrabold mt-1">{org.name}</h1>
            <p className="text-gray-500">{label}</p>
          </div>

          <div className="no-print"><PrintButton /></div>

          {/* Plain-language summary */}
          <Card className="bg-blue-50 border-blue-200 text-[15px] leading-relaxed text-blue-900">
            <Summary stats={stats} label={label} />
          </Card>

          {/* KPI strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <StatCard value={String(stats.leadCount)}         label="Total leads" />
            <StatCard value={fmtSec(stats.avgResponseSec)}    label="Avg response" />
            <StatCard value={fmtSec(stats.medianResponseSec)} label="Median response" />
            <StatCard value={fmtPct(stats.replyRate)}         label="Reply rate" />
            <StatCard value={String(stats.convertedCount)}    label="Converted" />
            <StatCard value={String(stats.disqualifiedCount)} label="Disqualified" />
          </div>

          {/* Lead quality */}
          <div>
            <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Lead quality breakdown</p>
            <div className="grid grid-cols-3 gap-3">
              <ScoreTile count={stats.byScore.HOT}  label="HOT"  cls="bg-red-50 text-red-700" />
              <ScoreTile count={stats.byScore.WARM} label="WARM" cls="bg-amber-50 text-amber-700" />
              <ScoreTile count={stats.byScore.COLD} label="COLD" cls="bg-blue-50 text-blue-700" />
            </div>
          </div>

          {/* By source */}
          {stats.bySource.length > 0 && (
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Leads by source</p>
              <Table
                columns={[
                  { key: "name", label: "Source" },
                  { key: "type", label: "Type" },
                  { key: "count", label: "Leads", align: "right" },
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
                { key: "count",  label: "Count", align: "right" },
              ]}
              rows={Object.entries(stats.byStatus).sort((a, b) => b[1] - a[1]).map(([status, count]) => ({ status, count }))}
              emptyLabel="No leads this period"
            />
          </div>

          {/* Footer */}
          <p className="text-center text-xs text-gray-400 pt-4 border-t border-border">
            Generated by Velolead · {new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}
          </p>
        </div>
      </div>
    </>
  );
}

// ── sub-components ────────────────────────────────────────────────────────────

function Summary({ stats, label }: { stats: OrgStats; label: string }) {
  return (
    <p>
      In <strong>{label}</strong>, you received{" "}
      <strong>{stats.leadCount} lead{stats.leadCount !== 1 ? "s" : ""}</strong>.{" "}
      {stats.contactedCount > 0 && (
        <>We auto-responded to <strong>{stats.contactedCount}</strong> with an average response time of{" "}
          <strong>{fmtSec(stats.avgResponseSec)}</strong>
          {stats.medianResponseSec !== null && <> (median {fmtSec(stats.medianResponseSec)})</>}.{" "}
        </>
      )}
      {stats.replyCount > 0 && (
        <><strong>{stats.replyCount}</strong> replied back ({fmtPct(stats.replyRate)} reply rate).{" "}</>
      )}
      {stats.convertedCount > 0 ? (
        <><strong>{stats.convertedCount}</strong> converted — <strong>{Math.round((stats.convertedCount / stats.leadCount) * 100)}%</strong> of all leads.</>
      ) : (
        <>No leads marked as converted yet.</>
      )}
    </p>
  );
}

function ScoreTile({ count, label, cls }: { count: number; label: string; cls: string }) {
  return (
    <div className={`rounded-xl p-4 text-center ${cls}`}>
      <div className="text-2xl font-extrabold leading-none">{count}</div>
      <div className="text-xs font-bold mt-1.5">{label}</div>
    </div>
  );
}
