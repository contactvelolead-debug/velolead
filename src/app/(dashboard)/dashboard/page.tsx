import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { leadRepo } from "@/db/repositories/leadRepo";
import { rankLeads, extractEnquiry } from "@/core/leads/rankLeads";
import { getOrgStats } from "@/core/analytics/orgStats";
import { StatCard, Badge, EmptyState } from "@/components/ui";
import { cn } from "@/lib/cn";
import type { BadgeVariant } from "@/components/ui";

export const dynamic = "force-dynamic";

// ── helpers (logic unchanged) ─────────────────────────────────────────────────

// India has no DST, so a fixed offset is exact — same constant the nudge,
// booking, digest and billing layers use.
const IST_OFFSET_MS = 5.5 * 3_600_000;

/**
 * "Today" in IST, not UTC.
 *
 * A UTC day runs 05:30–05:29 IST, so an owner checking the dashboard at 2am saw
 * leads from the previous day counted as today's — and leads that arrived after
 * midnight missing entirely. Every customer is an Indian business reading an
 * Indian calendar.
 */
function todayRange(): { from: Date; to: Date } {
  const nowIst = new Date(Date.now() + IST_OFFSET_MS);
  const istMidnight = Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate());
  const from = new Date(istMidnight - IST_OFFSET_MS); // that IST midnight, as a UTC instant
  const to   = new Date(from.getTime() + 86_400_000 - 1);
  return { from, to };
}

function fmtSec(sec: number | null): string {
  if (sec === null) return "—";
  if (sec < 60) return `${Math.round(sec)}s`;
  return `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
}

function timeAgo(date: Date): string {
  const s = Math.floor((Date.now() - date.getTime()) / 1000);
  if (s < 60)    return "just now";
  if (s < 3600)  return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function greeting(): string {
  // IST, not UTC. The server runs in UTC, so an Indian owner opening the app at
  // 9am was greeted with "Good morning" only until 5:30am their time, and got
  // "Good evening" from half past midnight. Small, but it is the first line
  // they read every day.
  const h = new Date(Date.now() + (5 * 60 + 30) * 60_000).getUTCHours();
  if (h < 12) return "morning";
  if (h < 17) return "afternoon";
  return "evening";
}

function waLink(phone: string): string {
  const digits = phone.replace(/[^\d]/g, "");
  const cc = digits.startsWith("91") && digits.length >= 12 ? digits : `91${digits}`;
  return `https://wa.me/${cc}`;
}

const SCORE_VARIANT: Record<string, BadgeVariant> = {
  HOT: "hot", WARM: "warm", COLD: "cold",
};
const SCORE_LABEL: Record<string, string> = {
  HOT: "🔥 Hot", WARM: "🌤 Warm", COLD: "❄ Cold",
};
const REACH_VARIANT: Record<string, BadgeVariant> = {
  VALID: "valid", SUSPECT: "suspect", UNKNOWN: "unknown",
};
const REACH_LABEL: Record<string, string> = {
  VALID: "✓ Reachable", SUSPECT: "⚠ Suspect", UNKNOWN: "? Unknown",
};

// ── page ──────────────────────────────────────────────────────────────────────

export default async function DashboardPage() {
  const { orgId, org } = await requireOrg();

  const { from, to } = todayRange();
  const [leads, todayStats] = await Promise.all([
    leadRepo.findMany(orgId, { take: 100 }),
    getOrgStats(orgId, from, to),
  ]);
  const { top } = rankLeads(leads, 3);

  return (
    <div className="space-y-6">
      {/* Greeting */}
      <div>
        <h1 className="text-xl font-bold text-ink">
          Good {greeting()}, {org.name.split("'")[0]}
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Here&apos;s what needs your attention today.
        </p>
      </div>

      {/* Today stats */}
      <div className="grid grid-cols-3 gap-3">
        <StatCard value={String(todayStats.leadCount)}        label="Leads today"  />
        <StatCard value={fmtSec(todayStats.avgResponseSec)}  label="Avg response" />
        <StatCard value={String(todayStats.convertedCount)}  label="Won today"    />
      </div>

      {/* Call these now */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
            {top.length > 0 ? "Call these now" : "No leads yet"}
          </p>
          <Link href="/leads" className="text-xs font-semibold text-brand hover:underline">
            All leads →
          </Link>
        </div>

        {top.length === 0 ? (
          <EmptyState
            icon="📭"
            title="No leads yet"
            description="Connect your Facebook page or add a lead manually to get started."
          />
        ) : (
          <div className="space-y-3">
            {top.map((lead) => {
              const enquiry  = extractEnquiry(lead.rawPayload);
              const scoreVar = lead.score ? SCORE_VARIANT[lead.score] : null;
              const reachVar = REACH_VARIANT[lead.reachabilityStatus] ?? "unknown";
              return (
                <div
                  key={lead.id}
                  className="bg-white border border-border rounded-xl shadow-card p-4 space-y-3"
                >
                  {/* Name + badges */}
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold text-ink leading-snug">{lead.name ?? "Unknown"}</span>
                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                      {scoreVar && (
                        <Badge variant={scoreVar}>{SCORE_LABEL[lead.score!]}</Badge>
                      )}
                      <Badge variant={reachVar}>
                        {REACH_LABEL[lead.reachabilityStatus] ?? "? Unknown"}
                      </Badge>
                    </div>
                  </div>

                  {/* Enquiry one-liner */}
                  {enquiry && (
                    <p className="text-sm text-gray-500 line-clamp-1">
                      &ldquo;{enquiry}&rdquo;
                    </p>
                  )}

                  {/* Time */}
                  <p className="text-xs text-gray-400">{timeAgo(lead.createdAt)}</p>

                  {/* Actions */}
                  {lead.phone ? (
                    <div className="space-y-2">
                      <a
                        href={`tel:${lead.phone.replace(/\s/g, "")}`}
                        title="Opens your phone&apos;s dialer — tap this on your mobile, not on a laptop"
                        className="flex items-center justify-center gap-2 w-full min-h-[44px] rounded-lg bg-brand hover:bg-brand-dark active:scale-[.98] text-white text-sm font-bold transition-colors"
                      >
                        📞 Call {lead.phone}
                      </a>
                      <a
                        href={waLink(lead.phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-2 w-full min-h-[44px] rounded-lg bg-white hover:bg-canvas active:scale-[.98] border border-border text-ink text-sm font-semibold transition-colors"
                      >
                        💬 WhatsApp
                      </a>
                    </div>
                  ) : lead.email ? (
                    <p className="text-sm text-gray-500">{lead.email}</p>
                  ) : null}

                  {/* View link */}
                  <Link
                    href={`/leads/${lead.id}`}
                    className="block text-xs text-center text-brand hover:underline font-medium"
                  >
                    View conversation →
                  </Link>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Quick links */}
      <div className="grid grid-cols-2 gap-3">
        <QuickLink href="/leads"     emoji="📋" label="All leads"  sub={`${leads.length} total`} />
        <QuickLink href="/analytics" emoji="📊" label="Analytics"  sub="Monthly stats"           />
      </div>
    </div>
  );
}

// ── Quick link tile ───────────────────────────────────────────────────────────

function QuickLink({
  href, emoji, label, sub,
}: {
  href: string; emoji: string; label: string; sub: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 bg-white border border-border rounded-xl shadow-card p-4 hover:bg-canvas transition-colors"
    >
      <span className="text-2xl">{emoji}</span>
      <div className="min-w-0">
        <p className="font-semibold text-sm text-ink">{label}</p>
        <p className="text-xs text-gray-500 mt-0.5">{sub}</p>
      </div>
    </Link>
  );
}
