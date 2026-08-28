import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { env } from "@/lib/env";
import { PageHeader, Badge, Card, EmptyState } from "@/components/ui";
import type { BadgeVariant } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * Meta Lead Ads needs an approved Facebook app. Until META_APP_ID is set, the
 * OAuth route can only fail, so the entry point is shown as "Coming soon"
 * instead of a button that dead-ends on a Facebook error page.
 *
 * Env-driven on purpose: setting META_APP_ID after approval turns it on with no
 * code change. Note this is the ONLY one of the six lead sources that needs
 * Meta — the other five work today.
 */
const metaAvailable = () => Boolean(env.META_APP_ID);

// ── helpers ───────────────────────────────────────────────────────────────────

function timeAgo(date: Date): string {
  const s = Math.floor((Date.now() - date.getTime()) / 1000);
  if (s < 60)    return "just now";
  if (s < 3600)  return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

// Source type metadata (display info only — no logic change)
const SOURCE_META: Record<string, { icon: string; label: string; managePath?: string }> = {
  META:         { icon: "📱", label: "Meta Lead Ads",  managePath: "/api/auth/facebook" },
  WEBSITE_FORM: { icon: "🌐", label: "Website Form",   managePath: "/sources/website"  },
  INDIAMART:    { icon: "🏭", label: "IndiaMART",      managePath: "/sources/indiamart"},
  EMAIL_INBOX:  { icon: "📧", label: "Email-to-Lead",  managePath: "/sources/email"    },
  GOOGLE_ADS:   { icon: "🟢", label: "Google Ads",     managePath: "/sources/google"   },
  SIMULATED:    { icon: "🧪", label: "Simulated / Test" },
};

function sourceStatus(
  isActive: boolean,
  config: unknown,
): { label: string; variant: BadgeVariant } {
  if (!isActive) return { label: "Inactive", variant: "cancelled" };
  const cfg = config as Record<string, unknown> | null;
  if (cfg?.needsReconnect) return { label: "Reconnect needed", variant: "suspect" };
  // A Meta page whose leadgen webhook subscription failed. connectPage stores the
  // outcome but creates the LeadSource either way, so without this the source
  // showed "Live" while Meta was never going to deliver a single lead — the owner
  // watches a green badge and waits for leads that cannot arrive. Only false is
  // treated as broken: undefined means a source that has no webhook step at all.
  if (cfg?.webhookSubscribed === false) {
    return { label: "Not receiving leads", variant: "suspect" };
  }
  if (cfg?.apiKey === undefined && cfg !== null && Object.keys(cfg).length === 0) {
    return { label: "Not configured", variant: "unknown" };
  }
  return { label: "Live", variant: "active" };
}

// ── page ──────────────────────────────────────────────────────────────────────

export default async function SourcesPage() {
  const { orgId } = await requireOrg();

  const sources = await db.leadSource.findMany({
    where:   { orgId },
    orderBy: { createdAt: "asc" },
  });

  // One query: last lead + count per source
  const leadStats = await db.lead.groupBy({
    by:    ["sourceId"],
    where: { orgId, sourceId: { not: null } },
    _count: { id: true },
    _max:   { createdAt: true },
  });

  const statsMap = new Map(
    leadStats.map((r) => [
      r.sourceId!,
      { count: r._count.id, lastAt: r._max.createdAt },
    ]),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Connected sources"
        subtitle="Every channel that feeds leads into Velolead."
        action={
          <Link
            href="/sources/website"
            className="px-3.5 py-2 bg-brand hover:bg-brand-dark text-white text-sm font-bold rounded-lg transition-colors"
          >
            + Add source
          </Link>
        }
      />

      {/* Source list */}
      {sources.length === 0 ? (
        <EmptyState
          icon="🔌"
          title="No sources connected"
          description={
            metaAvailable()
              ? "Connect a Facebook Page, add a website form, or configure IndiaMART to start receiving leads."
              : "Start with Email-to-Lead — just auto-forward the lead emails you already get from 99acres, JustDial, MagicBricks or Facebook, and they'll flow in automatically."
          }
          action={
            metaAvailable() ? (
              <a
                href="/api/auth/facebook"
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] bg-brand hover:bg-brand-dark text-white text-sm font-bold rounded-lg transition-colors"
              >
                📱 Connect Facebook Page
              </a>
            ) : (
              <Link
                href="/sources/email"
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] bg-brand hover:bg-brand-dark text-white text-sm font-bold rounded-lg transition-colors"
              >
                📧 Set up Email-to-Lead
              </Link>
            )
          }
        />
      ) : (
        <div className="space-y-3">
          {sources.map((source) => {
            const meta  = SOURCE_META[source.type] ?? { icon: "📡", label: source.type };
            const stats = statsMap.get(source.id);
            const { label: statusLabel, variant: statusVariant } = sourceStatus(source.isActive, source.config);
            const cfg   = source.config as Record<string, unknown> | null;

            return (
              <Card key={source.id} className="flex items-start justify-between gap-4">
                {/* Left: icon + details */}
                <div className="flex items-start gap-3 min-w-0">
                  <span className="text-2xl shrink-0 mt-0.5" aria-hidden>{meta.icon}</span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-sm text-ink">{source.name}</p>
                      <Badge variant={statusVariant}>{statusLabel}</Badge>
                    </div>
                    <p className="text-xs text-gray-400 mt-0.5">{meta.label}</p>

                    {/* Stats row */}
                    <div className="flex flex-wrap gap-3 mt-2 text-xs text-gray-400">
                      <span>
                        {stats?.count ?? 0} lead{stats?.count !== 1 ? "s" : ""} total
                      </span>
                      {stats?.lastAt ? (
                        <span>Last received {timeAgo(stats.lastAt)}</span>
                      ) : (
                        <span>No leads yet</span>
                      )}
                      {/* IndiaMART: show last polled */}
                      {source.type === "INDIAMART" && typeof cfg?.lastPolledAt === "string" && (
                        <span>Last polled {timeAgo(new Date(cfg.lastPolledAt))}</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: action button */}
                {meta.managePath && (
                  <Link
                    href={meta.managePath}
                    className="shrink-0 px-3 py-1.5 bg-white border border-border hover:bg-canvas text-sm font-semibold text-ink rounded-lg transition-colors"
                  >
                    {statusVariant === "suspect" ? "Reconnect" : "Manage"}
                  </Link>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Add source shortcuts — shown always */}
      <div>
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">
          Add a source
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {metaAvailable() ? (
            <SourceShortcut
              icon="📱"
              label="Facebook / Meta"
              description="Lead Ads auto-response"
              href="/api/auth/facebook"
              external
            />
          ) : (
            <SourceShortcut
              icon="📱"
              label="Facebook / Meta"
              description="Facebook lead emails work today — use Email-to-Lead"
              href="/sources/email"
              comingSoon
            />
          )}
          <SourceShortcut
            icon="📧"
            label="Email-to-Lead"
            description="99acres, JustDial, incl. Facebook lead emails"
            href="/sources/email"
          />
          <SourceShortcut
            icon="🟢"
            label="Google Ads"
            description="Google & YouTube lead forms"
            href="/sources/google"
          />
          <SourceShortcut
            icon="🌐"
            label="Website Form"
            description="Embed on any page"
            href="/sources/website"
          />
          <SourceShortcut
            icon="🏭"
            label="IndiaMART"
            description="Polled every 30 min"
            href="/sources/indiamart"
          />
          <SourceShortcut
            icon="🔗"
            label="Other platforms"
            description="Webhook / Zapier — for developers"
            href="/sources/connect"
          />
        </div>
      </div>
    </div>
  );
}

function SourceShortcut({
  icon, label, description, href, external, comingSoon,
}: {
  icon: string; label: string; description: string; href: string;
  external?: boolean;
  /** Not connectable yet — still clickable, but routed to the workaround. */
  comingSoon?: boolean;
}) {
  const cls = "flex items-center gap-3 p-4 bg-white border border-border rounded-xl hover:bg-canvas transition-colors";
  const inner = (
    <>
      <span className={`text-xl shrink-0 ${comingSoon ? "opacity-50" : ""}`} aria-hidden>{icon}</span>
      <div className="min-w-0">
        <p className="font-semibold text-sm text-ink flex items-center gap-1.5 flex-wrap">
          {label}
          {comingSoon && <Badge variant="pending-pay">Coming soon</Badge>}
        </p>
        <p className="text-xs text-gray-400 mt-0.5">{description}</p>
      </div>
    </>
  );
  return external
    ? <a href={href} className={cls}>{inner}</a>
    : <Link href={href} className={cls}>{inner}</Link>;
}
