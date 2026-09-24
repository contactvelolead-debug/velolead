import { requireOrg } from "@/auth/requireOrg";
import { getOrgStats } from "@/core/analytics/orgStats";
import { getLeadTrend } from "@/core/analytics/leadTrend";
import { PageHeader, Card } from "@/components/ui";
import { cn } from "@/lib/cn";
import { FunnelChart } from "@/components/charts/FunnelChart";
import { TrendChart } from "@/components/charts/TrendChart";
import { DonutChart } from "@/components/charts/DonutChart";
import { SourceBars } from "@/components/charts/SourceBars";
import { getClientSetupChecklist } from "@/core/org/clientSetupChecklist";
import Link from "next/link";

export const dynamic = "force-dynamic";

const TREND_DAYS = 30;

// India has no DST, so a fixed offset is exact — same constant used elsewhere.
const IST_OFFSET_MS = 5.5 * 3_600_000;

/**
 * Last 30 days INCLUDING today, bucketed on IST days — not UTC.
 *
 * A UTC boundary splits each day at 05:30 IST, so a lead that arrived at 1am
 * landed on the previous bar of the trend chart. Every daily figure the owner
 * reads was quietly shifted by five and a half hours.
 */
function last30Range(): { from: Date; to: Date } {
  const now = new Date();
  const nowIst = new Date(now.getTime() + IST_OFFSET_MS);
  const istMidnight = Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate());
  const from = new Date(istMidnight - IST_OFFSET_MS - (TREND_DAYS - 1) * 86_400_000);
  return { from, to: now };
}

export default async function InsightsPage() {
  const { orgId } = await requireOrg();

  const { from, to } = last30Range();
  const [stats30, trend, setup] = await Promise.all([
    getOrgStats(orgId, from, to),
    getLeadTrend(orgId, from, to),
    getClientSetupChecklist(orgId, undefined, "self"),
  ]);

  // Before the first lead, four charts that each say "no data" tell the owner
  // nothing they did not already know and make a working product look broken.
  // What they actually need is the list of things standing between them and
  // lead number one — the same six checks the agency sees about a client.
  const firstRun = stats30.leadCount === 0 && setup.missing > 0;

  const funnelStages = [
    { label: "Leads",     value: stats30.leadCount },
    { label: "Contacted", value: stats30.contactedCount },
    { label: "Replied",   value: stats30.replyCount },
    { label: "Qualified", value: (stats30.byStatus["QUALIFIED"] ?? 0) + (stats30.byStatus["CONVERTED"] ?? 0) },
    { label: "Converted", value: stats30.convertedCount },
  ];

  const donutSegments = [
    { label: "Hot",  value: stats30.byScore.HOT,  colorClass: "text-hot" },
    { label: "Warm", value: stats30.byScore.WARM, colorClass: "text-warm" },
    { label: "Cold", value: stats30.byScore.COLD, colorClass: "text-cold" },
  ];

  const sourceItems = stats30.bySource.map((s) => ({
    label: s.name || s.type,
    value: s.count,
  }));

  if (firstRun) {
    const done = setup.items.length - setup.missing;
    return (
      <div className="space-y-5">
        <PageHeader
          title="Let’s get your first lead"
          subtitle={`${done} of ${setup.items.length} done. Each one takes a few minutes, and the order below is the order they matter in.`}
        />

        <Card className="space-y-3">
          <div className="h-1.5 w-full bg-gray-100 rounded-full overflow-hidden" aria-hidden>
            <div
              className="h-full bg-brand rounded-full transition-all"
              style={{ width: `${Math.round((done / setup.items.length) * 100)}%` }}
            />
          </div>

          <ul className="divide-y divide-gray-100">
            {setup.items.map((i) => (
              <li key={i.key} className="py-2.5 flex items-start gap-3">
                <span
                  className={cn(
                    "shrink-0 mt-0.5 w-5 h-5 rounded-full grid place-items-center text-[11px] font-bold",
                    i.done ? "bg-valid text-white" : "bg-gray-100 text-gray-400",
                  )}
                  aria-hidden
                >
                  {i.done ? "✓" : ""}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm font-semibold", i.done ? "text-gray-400 line-through" : "text-ink")}>
                    {i.label}
                  </p>
                  {!i.done && <p className="text-xs text-gray-500 leading-relaxed mt-0.5">{i.why}</p>}
                </div>
                {!i.done && (
                  <Link
                    href={i.href}
                    className="shrink-0 text-xs font-bold text-brand hover:underline whitespace-nowrap mt-0.5"
                  >
                    Set up →
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </Card>

        <p className="text-xs text-gray-400 text-center">
          Your charts appear here as soon as the first lead arrives.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        subtitle="How your leads performed over the last 30 days."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Card className="lg:col-span-2 space-y-3">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
            Daily leads
          </p>
          <TrendChart points={trend} rangeDays={TREND_DAYS} />
        </Card>

        <Card className="space-y-3">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
            Conversion funnel
          </p>
          <FunnelChart stages={funnelStages} />
        </Card>

        <Card className="space-y-3">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
            Lead quality
          </p>
          <DonutChart segments={donutSegments} centerLabel="scored" />
        </Card>

        <Card className="lg:col-span-2 space-y-3">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
            Lead sources
          </p>
          <SourceBars items={sourceItems} />
        </Card>
      </div>
    </div>
  );
}
