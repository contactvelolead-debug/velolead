import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { getRepStats } from "@/core/analytics/repStats";
import { getSeatUsage } from "@/core/billing/usage";
import { db } from "@/db/prisma";
import { PageHeader, Card, Badge, StatCard, EmptyState } from "@/components/ui";
import { TeamManagement } from "./TeamManagement";

export const dynamic = "force-dynamic";

// ── helpers ───────────────────────────────────────────────────────────────────

function fmtSec(sec: number | null): string {
  if (sec === null) return "—";
  if (sec < 60) return `${Math.round(sec)}s`;
  return `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
}
function currentMonth(): string { return new Date().toISOString().slice(0, 7); }
function isValidMonth(m?: string): m is string { return typeof m === "string" && /^\d{4}-\d{2}$/.test(m); }
function monthRange(month: string): { from: Date; to: Date } {
  const from = new Date(`${month}-01T00:00:00.000Z`);
  const to   = new Date(from); to.setUTCMonth(to.getUTCMonth() + 1); to.setUTCMilliseconds(-1);
  return { from, to };
}
function shiftMonth(month: string, d: number): string {
  const x = new Date(`${month}-15`); x.setUTCMonth(x.getUTCMonth() + d);
  return x.toISOString().slice(0, 7);
}
function monthLabel(month: string): string {
  return new Date(`${month}-15`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

// ── page ──────────────────────────────────────────────────────────────────────

export default async function SalespeoplePage({
  searchParams,
}: {
  searchParams?: { month?: string };
}) {
  const { orgId, user } = await requireOrg();
  const month = isValidMonth(searchParams?.month) ? searchParams!.month! : currentMonth();
  const { from, to } = monthRange(month);

  const [stats, seat, members, pending] = await Promise.all([
    getRepStats(orgId, from, to),
    getSeatUsage(orgId),
    db.user.findMany({ where: { orgId }, select: { id: true, name: true, email: true, role: true }, orderBy: { createdAt: "asc" } }),
    db.invitation.findMany({ where: { orgId, status: "PENDING" }, select: { id: true, email: true }, orderBy: { createdAt: "desc" } }),
  ]);

  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const isCurrent = month === currentMonth();
  const isAdmin = user.role === "ADMIN";

  const totalLeads = stats.reduce((a, r) => a + r.total, 0);
  const totalWon   = stats.reduce((a, r) => a + r.convertedCount, 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Team" subtitle="Members, invites, and per-rep performance." />

      {/* ── Team management ──────────────────────────────────────────────── */}
      <TeamManagement members={members} pending={pending} seat={seat} isAdmin={isAdmin} />

      {/* ── Performance ──────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between pt-2">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Performance</p>
        <div className="flex items-center gap-2">
          <Link href={`/salespeople?month=${prev}`} className="px-2.5 py-1.5 bg-white border border-border rounded-lg text-sm text-gray-600 hover:bg-canvas transition-colors">←</Link>
          <span className="text-sm font-semibold text-ink min-w-[110px] text-center">{monthLabel(month)}</span>
          {!isCurrent && (
            <Link href={`/salespeople?month=${next}`} className="px-2.5 py-1.5 bg-white border border-border rounded-lg text-sm text-gray-600 hover:bg-canvas transition-colors">→</Link>
          )}
        </div>
      </div>

      {stats.length === 0 ? (
        <EmptyState icon="👥" title="No performance data yet" description="Once leads are assigned, each rep's stats appear here." />
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <StatCard value={String(totalLeads)} label="Leads assigned" />
            <StatCard value={String(totalWon)}   label="Won" />
            <StatCard value={String(stats.length)} label="Reps" />
          </div>

          <div className="space-y-3">
            {stats.map((rep) => (
              <Card key={rep.userId} className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-ink truncate">{rep.name ?? rep.email}</p>
                    {rep.name && <p className="text-xs text-gray-400 truncate">{rep.email}</p>}
                  </div>
                  <Badge variant="neutral">{rep.role}</Badge>
                </div>
                <div className="grid grid-cols-4 gap-2 pt-1 border-t border-gray-50">
                  <RepStat label="Leads"        value={String(rep.total)} />
                  <RepStat label="Avg response" value={fmtSec(rep.avgResponseSec)} />
                  <RepStat label="Won"          value={String(rep.convertedCount)} />
                  <RepStat label="Quality" value={rep.total > 0 ? `${rep.byScore.HOT}/${rep.byScore.WARM}/${rep.byScore.COLD}` : "—"} hint={rep.total > 0 ? "H/W/C" : undefined} />
                </div>
              </Card>
            ))}
          </div>
        </>
      )}

      {/* Routing pointer */}
      <Card className="bg-canvas">
        <p className="text-xs text-gray-500">
          <strong className="text-ink">Lead distribution</strong> is controlled in{" "}
          <Link href="/settings/routing" className="text-brand hover:underline font-medium">Settings → Routing</Link>{" "}
          — round-robin, by area/pincode, or by lead type.
        </p>
      </Card>
    </div>
  );
}

function RepStat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="text-center pt-2">
      <div className="font-extrabold text-base text-ink leading-none">{value}</div>
      <div className="text-[10px] text-gray-400 mt-1 uppercase tracking-wide font-semibold">{label}</div>
      {hint && <div className="text-[9px] text-gray-300 mt-0.5">{hint}</div>}
    </div>
  );
}
