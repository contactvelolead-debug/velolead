import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { leadRepo, withPausedLeads } from "@/db/repositories/leadRepo";
import { rankLeads, extractEnquiry } from "@/core/leads/rankLeads";
import { isFacebookViaEmail, isWhatsAppInbound, whatsAppAdHeadline } from "@/core/leads/leadSource";
import { db } from "@/db/prisma";
import { env } from "@/lib/env";
import { Badge, EmptyState, ContactIssueNotice, TakeoverBadge } from "@/components/ui";
import { getWaitingSince } from "@/core/leads/humanTakeover";
import type { BadgeVariant } from "@/components/ui";
import { getContactIssues } from "@/core/leads/contactIssue";
import { formatSlotLabelEn } from "@/core/booking/generateSlots";

export const dynamic = "force-dynamic";

// ── helpers (logic unchanged) ─────────────────────────────────────────────────

function timeAgo(date: Date): string {
  const s = Math.floor((Date.now() - date.getTime()) / 1000);
  if (s < 60)    return "just now";
  if (s < 3600)  return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function fmtResponseTime(firstResponseAt: Date | null, createdAt: Date): string {
  if (!firstResponseAt) return "—";
  const s = (firstResponseAt.getTime() - createdAt.getTime()) / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  // Round to whole seconds FIRST. Rounding the remainder instead lets 119.6s
  // render as "1m 60s", because Math.round(59.6) is 60.
  const whole = Math.round(s);
  return `${Math.floor(whole / 60)}m ${whole % 60}s`;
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
  VALID: "✓ Valid", SUSPECT: "⚠ Suspect", UNKNOWN: "? Unknown",
};
const STATUS_VARIANT: Record<string, BadgeVariant> = {
  NEW:          "new",
  CONTACTED:    "neutral",
  QUALIFYING:   "warm",
  QUALIFIED:    "valid",
  CONVERTED:    "active",
  DISQUALIFIED: "cancelled",
};
// Where the lead came from — shown so the owner always knows the platform.
const SOURCE_LABEL: Record<string, string> = {
  META:         "📱 Meta",
  WEBSITE_FORM: "🌐 Website",
  INDIAMART:    "🏭 IndiaMART",
  EMAIL_INBOX:  "📧 Email",
  GOOGLE_ADS:   "🟢 Google Ads",
  SIMULATED:    "🧪 Test",
};

// ── page ──────────────────────────────────────────────────────────────────────

export default async function LeadsPage({
  searchParams,
}: {
  searchParams?: { connected?: string; view?: string };
}) {
  const { orgId } = await requireOrg();

  const [newest, paused, metaSource] = await Promise.all([
    leadRepo.findMany(orgId),
    // Paused leads of ANY age — a customer waiting on the owner must never fall
    // off the end of the newest-100 list.
    leadRepo.findPaused(orgId),
    db.leadSource.findFirst({
      where:  { orgId, type: "META", isActive: true },
      select: { config: true },
    }),
  ]);
  const leads = withPausedLeads(newest, paused);

  // Why a lead got no auto-response (no phone, templates pending, billing paused…).
  // One batched, org-scoped query — never N+1 across the list.
  // Leads a person has taken over (AI paused), and whether each customer is
  // waiting on a reply. Batched and org-scoped, like the contact issues.
  const [issues, waiting] = await Promise.all([
    getContactIssues(orgId, leads.map((l) => l.id)),
    getWaitingSince(orgId, leads.filter((l) => l.aiPausedAt).map((l) => l.id)),
  ]);

  // Booked times, so a lead the owner is about to cold-call visibly already has
  // an appointment. One batched query, same reason.
  const appointments = new Map<string, Date>();
  if (leads.length > 0) {
    const rows = await db.appointment.findMany({
      where:   { orgId, status: "CONFIRMED", leadId: { in: leads.map((l) => l.id) }, scheduledFor: { gte: new Date() } },
      orderBy: { scheduledFor: "asc" },
      select:  { leadId: true, scheduledFor: true },
    });
    // Ascending order means the first row per lead is the soonest one.
    for (const r of rows) {
      if (r.scheduledFor && !appointments.has(r.leadId)) appointments.set(r.leadId, r.scheduledFor);
    }
  }

  const metaConfig    = metaSource?.config as { needsReconnect?: boolean } | null;
  const hasLiveSource = metaSource && !metaConfig?.needsReconnect;
  const justConnected = searchParams?.connected === "1";
  // "Waiting for you" — only the leads the owner has taken over.
  const viewYours     = searchParams?.view === "yours";
  const yoursCount    = waiting.size;
  const waitingCount  = Array.from(waiting.values()).filter(Boolean).length;
  const shown         = viewYours ? leads.filter((l) => waiting.has(l.id)) : leads;
  const { top, rest } = rankLeads(shown);

  return (
    <div className="space-y-4">

      {/* ── Connected toast ──────────────────────────────────────────────── */}
      {justConnected && (
        <div className="flex items-center gap-2 px-4 py-3 bg-green-50 border border-green-200 rounded-xl text-sm font-semibold text-green-700">
          ✓ Facebook Page connected — leads will start arriving automatically.
        </div>
      )}

      {/* ── Connect Facebook CTA ─────────────────────────────────────────── */}
      {/* Same gate as /sources: without META_APP_ID this link can only return a 500. */}
      {!hasLiveSource && env.META_APP_ID && (
        <a
          href="/api/auth/facebook"
          className="flex items-center gap-3 p-4 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100 transition-colors"
        >
          <span className="text-2xl shrink-0">📱</span>
          <div className="min-w-0">
            <p className="font-bold text-sm text-blue-900">Connect your Facebook Page</p>
            <p className="text-xs text-blue-600 mt-0.5">
              Auto-respond to your Meta Lead Ads leads →
            </p>
          </div>
        </a>
      )}

      {/* ── Page header ──────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-ink">
          {top.length > 0 ? "Call these now" : "Leads"}
        </h1>
        <div className="flex items-center gap-2">
          <span className="text-sm text-gray-400">{leads.length}</span>
          {/* A plain link, not a fetch: the browser handles the download and the
              Content-Disposition header names the file. Hidden with no leads,
              where it would only offer an empty spreadsheet. */}
          {leads.length > 0 && (
            <a
              href="/api/leads/export"
              className="px-3 py-1.5 bg-white border border-border hover:bg-canvas text-sm font-semibold text-ink rounded-lg transition-colors"
              title="Download every lead as a CSV you can open in Excel"
            >
              Export
            </a>
          )}
          <Link
            href="/leads/new"
            className="px-3 py-1.5 bg-brand hover:bg-brand-dark text-white text-sm font-bold rounded-lg transition-colors"
          >
            + Add
          </Link>
        </div>
      </div>

      {/* ── Waiting for you — leads the owner took over (AI paused) ─────── */}
      {(yoursCount > 0 || viewYours) && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl text-sm">
          <span className="text-blue-900">
            {viewYours
              ? "Showing only leads you're handling yourself."
              : waitingCount > 0
              ? <>🙋 You&apos;re handling <strong>{yoursCount}</strong> lead{yoursCount === 1 ? "" : "s"} — <strong>{waitingCount}</strong> waiting for your reply.</>
              : <>🙋 You&apos;re handling <strong>{yoursCount}</strong> lead{yoursCount === 1 ? "" : "s"} yourself.</>}
          </span>
          <Link
            href={viewYours ? "/leads" : "/leads?view=yours"}
            className="shrink-0 font-semibold text-blue-800 hover:underline"
          >
            {viewYours ? "Show all" : "Waiting for you →"}
          </Link>
        </div>
      )}

      {viewYours && shown.length === 0 && (
        <EmptyState
          icon="🤖"
          title="Nothing waiting on you"
          description="The AI is handling every lead right now."
        />
      )}

      {/* ── Empty state ──────────────────────────────────────────────────── */}
      {leads.length === 0 && (
        <EmptyState
          icon="📭"
          title="No leads yet"
          description="Connect a lead source or add a lead manually."
        />
      )}

      {/* ── Top ranked — call now cards ──────────────────────────────────── */}
      {top.map((lead) => {
        const enquiry    = extractEnquiry(lead.rawPayload);
        const scoreVar   = lead.score ? SCORE_VARIANT[lead.score] : null;
        const reachVar   = REACH_VARIANT[lead.reachabilityStatus] ?? "unknown";
        const fbViaEmail = isFacebookViaEmail(lead.rawPayload);
        const waInbound  = isWhatsAppInbound(lead.rawPayload);
        const adHeadline = whatsAppAdHeadline(lead.rawPayload);
        const issue      = issues.get(lead.id) ?? null;
        const bookedAt   = appointments.get(lead.id) ?? null;

        return (
          <div
            key={lead.id}
            className="bg-white border border-border rounded-xl shadow-card p-4 space-y-3"
          >
            {/* Name + badges */}
            <div className="flex items-start justify-between gap-2">
              <Link
                href={`/leads/${lead.id}`}
                className="font-bold text-[1.0625rem] text-ink hover:text-brand transition-colors leading-snug"
              >
                {lead.name ?? "Unknown"}
              </Link>
              <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                {scoreVar
                  ? <Badge variant={scoreVar}>{SCORE_LABEL[lead.score!]}</Badge>
                  : <Badge variant="new">New</Badge>}
                <Badge variant={reachVar}>
                  {REACH_LABEL[lead.reachabilityStatus] ?? "? Unknown"}
                </Badge>
                {waiting.has(lead.id) && <TakeoverBadge waitingSince={waiting.get(lead.id) ?? null} />}
                {bookedAt && (
                  <Badge variant="valid" icon="📅">{formatSlotLabelEn(bookedAt, new Date())}</Badge>
                )}
                {issue && <Badge variant={issue.variant}>{issue.label}</Badge>}
              </div>
            </div>

            {/* Enquiry one-liner */}
            {enquiry && (
              <p className="text-sm text-gray-500 line-clamp-2 leading-relaxed">
                &ldquo;{enquiry}&rdquo;
              </p>
            )}

            {/* Why no auto-response went out + the one manual step that fixes it */}
            {issue && (
              <ContactIssueNotice
                label={issue.label}
                detail={issue.detail}
                action={issue.action}
                variant={issue.variant}
                email={lead.phone ? null : lead.email}
              />
            )}

            {/* Call + WhatsApp buttons */}
            {lead.phone ? (
              <div className="space-y-2">
                <a
                  href={`tel:${lead.phone.replace(/\s/g, "")}`}
                  title="Opens your phone&apos;s dialer — tap this on your mobile, not on a laptop"
                  className="flex items-center justify-center gap-2 w-full min-h-[48px] rounded-lg bg-brand hover:bg-brand-dark active:scale-[.98] text-white font-bold text-sm transition-colors"
                >
                  📞 Call {lead.phone}
                </a>
                <a
                  href={waLink(lead.phone)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 w-full min-h-[44px] rounded-lg bg-white hover:bg-canvas active:scale-[.98] border border-border text-ink font-semibold text-sm transition-colors"
                >
                  💬 WhatsApp
                </a>
              </div>
            ) : !issue && lead.email ? (
              // No phone AND no recorded issue (e.g. the job hasn't run yet) — still
              // hand the owner the email so the lead is never a dead end.
              <ContactIssueNotice
                label="📧 No phone number"
                detail="No phone number was captured, so we can't auto-respond on WhatsApp."
                action="Email this lead from your own business address:"
                variant="suspect"
                email={lead.email}
              />
            ) : null}

            {/* Meta row */}
            <div className="flex flex-wrap items-center gap-3 text-xs text-gray-400">
              {fbViaEmail ? (
                <Badge variant="neutral" icon="📱">Facebook (via email)</Badge>
              ) : waInbound ? (
                <Badge variant="neutral" icon="💬">
                  {adHeadline ? `WhatsApp ad — ${adHeadline}` : "Messaged you on WhatsApp"}
                </Badge>
              ) : lead.source?.type && SOURCE_LABEL[lead.source.type] ? (
                <span className="font-medium text-gray-500">{SOURCE_LABEL[lead.source.type]}</span>
              ) : null}
              <span>⚡ {fmtResponseTime(lead.firstResponseAt, lead.createdAt)}</span>
              <span>{timeAgo(lead.createdAt)}</span>
              {lead.email && (
                <span className="truncate max-w-[180px]">{lead.email}</span>
              )}
            </div>
          </div>
        );
      })}

      {/* ── All leads — collapsible ──────────────────────────────────────── */}
      {rest.length > 0 && (
        <details className="group mt-2">
          <summary className="flex items-center justify-between cursor-pointer list-none py-2 select-none">
            <span className="text-sm font-semibold text-gray-500 group-open:text-ink transition-colors">
              All leads
            </span>
            <span className="text-xs text-gray-400">
              {rest.length} more
            </span>
          </summary>

          <div className="mt-3 space-y-2">
            {rest.map((lead) => {
              const statusVar  = STATUS_VARIANT[lead.status] ?? "neutral";
              const reachVar   = REACH_VARIANT[lead.reachabilityStatus] ?? "unknown";
              const fbViaEmail = isFacebookViaEmail(lead.rawPayload);
              const waInbound  = isWhatsAppInbound(lead.rawPayload);
              const issue      = issues.get(lead.id) ?? null;
              const bookedAt   = appointments.get(lead.id) ?? null;
              return (
                <Link
                  key={lead.id}
                  href={`/leads/${lead.id}`}
                  className="flex items-center justify-between gap-3 px-4 py-3 bg-white border border-border rounded-xl hover:bg-canvas transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-ink truncate">
                      {lead.name ?? "Unknown"}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-gray-400 mt-0.5">
                      <span>{lead.phone ?? lead.email ?? "—"} · {timeAgo(lead.createdAt)}</span>
                      {fbViaEmail ? (
                        <Badge variant="neutral" icon="📱">Facebook (via email)</Badge>
                      ) : waInbound ? (
                        <Badge variant="neutral" icon="💬">WhatsApp</Badge>
                      ) : lead.source?.type && SOURCE_LABEL[lead.source.type] ? (
                        <span>· {SOURCE_LABEL[lead.source.type]}</span>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {/* A booked time outranks both — it is the one thing that tells
                        the owner not to just cold-call this lead. Then a contact
                        issue, which is more urgent than the plain status pill.
                        Only one pill so the row stays readable on a phone. */}
                    {/* A lead the owner took over outranks everything: the AI
                        will not answer it, so the owner must know it is theirs. */}
                    {waiting.has(lead.id)
                      ? <TakeoverBadge waitingSince={waiting.get(lead.id) ?? null} />
                      : bookedAt
                      ? <Badge variant="valid" icon="📅">{formatSlotLabelEn(bookedAt, new Date())}</Badge>
                      : issue
                      ? <Badge variant={issue.variant}>{issue.label}</Badge>
                      : <Badge variant={statusVar}>{lead.status}</Badge>}
                    <Badge variant={reachVar}>
                      {REACH_LABEL[lead.reachabilityStatus] ?? "?"}
                    </Badge>
                  </div>
                </Link>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}
