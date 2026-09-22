import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { resolveBillingState } from "@/core/billing/billingScope";
import { getOrgSetupStatus } from "@/core/org/setupStatus";
import { cn } from "@/lib/cn";

const NAV_LINKS = [
  { href: "/insights",        label: "Dashboard"},
  { href: "/leads",           label: "Leads"    },
  { href: "/sources",         label: "Sources"  },
  { href: "/analytics",       label: "Analytics"},
  { href: "/salespeople",     label: "Team"     },
  { href: "/settings/routing",label: "Routing"  },
  { href: "/agency",          label: "Agency"   },
  { href: "/billing",         label: "Billing"  },
  { href: "/settings/org",    label: "Settings" },
] as const;

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { org, orgId } = await requireOrg();

  // pathname injected by middleware — used for active link + subscription gate
  const pathname = headers().get("x-pathname") ?? "/";

  // ── Subscription gate ────────────────────────────────────────────────────
  // Resolved against the PAYING org: a solo customer bills for itself, while an
  // agency's client org inherits the agency's plan and trial. Gate on `allowed`
  // (ACTIVE plan OR live trial) — a brand-new org on its 7-day trial has no
  // subscription yet but must get in.
  const billing = await resolveBillingState(orgId);

  const isBillingPage = pathname.startsWith("/billing");
  if (!isBillingPage && !billing.allowed) {
    redirect("/billing");
  }

  // ── Reconnect check + setup/trial state for the banners ──────────────────
  const [staleSource, setup] = await Promise.all([
    db.leadSource.findFirst({
      where: {
        orgId,
        type:   "META",
        config: { path: ["needsReconnect"], equals: true },
      },
      select: { id: true },
    }),
    getOrgSetupStatus(orgId),
  ]);

  // On /billing the trial countdown is redundant — the page itself is the CTA.
  const trial = isBillingPage ? null : setup.trial;

  // While viewing a CLIENT, this banner is about the AGENCY's own org and reads as
  // if it were the client's ("WhatsApp isn't connected yet" on a page that is not
  // about the agency's WhatsApp at all). Those pages carry the client's own
  // checklist instead — see ClientSetupCard.
  const isClientView = pathname.startsWith("/agency/client/");
  const notice = isClientView ? null : setup.notice;

  return (
    <>
      {/* ── Sticky top bar ───────────────────────────────────────────────── */}
      <nav className="sticky top-0 z-20 bg-white border-b border-border">
        <div className="max-w-3xl mx-auto px-4 flex min-h-14 items-center gap-1 py-1.5">

          {/* Wordmark */}
          <Link
            href="/dashboard"
            className="shrink-0 mr-3 font-bold text-[1.05rem] text-brand tracking-tight hover:text-brand-dark transition-colors"
          >
            Velolead
          </Link>

          <div className="h-5 w-px bg-border shrink-0" aria-hidden />

          {/* Nav links — WRAPPING, not scrolling.
              These used to sit in an overflow-x-auto strip with the scrollbar
              hidden. Nine links do not fit in a 768px bar, so Agency, Billing
              and Settings scrolled out of sight with nothing on screen to say
              they existed: a customer could not reach Billing at all, which
              means they could not subscribe. Wrapping costs a slightly taller
              header on narrow screens and makes every destination reachable,
              which is the trade worth making for the page that takes money. */}
          <div className="flex-1 flex flex-wrap items-center gap-0.5 min-w-0 px-1">
            {NAV_LINKS.map(({ href, label }) => {
              const active = pathname === href || pathname.startsWith(href + "/");
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    "shrink-0 px-3 py-1.5 rounded-md text-sm font-medium whitespace-nowrap transition-colors",
                    active
                      ? "bg-brand/5 text-brand font-semibold"
                      : "text-gray-500 hover:text-ink hover:bg-gray-100",
                  )}
                >
                  {label}
                </Link>
              );
            })}
          </div>

          {/* Right: org name + avatar */}
          <div className="flex items-center gap-2.5 ml-2 shrink-0">
            <span className="hidden sm:block text-xs text-gray-500 max-w-[120px] truncate">
              {org.name}
            </span>
            <UserButton afterSignOutUrl="/sign-in" />
          </div>
        </div>
      </nav>

      {/* ── Reconnect banner ─────────────────────────────────────────────── */}
      {staleSource && (
        <div className="bg-amber-50 border-b border-amber-200">
          <div className="max-w-3xl mx-auto px-4 py-2.5 flex items-center justify-between gap-4">
            <p className="text-sm font-medium text-amber-800">
              ⚠ Your Facebook connection has expired — leads are paused.
            </p>
            <a
              href="/api/auth/facebook"
              className="shrink-0 px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 active:scale-[.98] text-white text-sm font-bold rounded-lg transition-colors"
            >
              Reconnect →
            </a>
          </div>
        </div>
      )}

      {/* ── Setup banner ─────────────────────────────────────────────────── */}
      {/* At most one notice, the most blocking. Without this, "WhatsApp not
          connected" and "templates awaiting approval" were completely silent —
          leads arrived and nothing visibly happened. */}
      {notice && (
        <div
          className={cn(
            "border-b",
            notice.severity === "critical"
              ? "bg-red-50 border-red-200"
              : "bg-amber-50 border-amber-200",
          )}
        >
          <div className="max-w-3xl mx-auto px-4 py-2.5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p
                className={cn(
                  "text-sm font-semibold",
                  notice.severity === "critical" ? "text-red-800" : "text-amber-800",
                )}
              >
                {notice.severity === "critical" ? "⚠" : "⏳"} {notice.title}
              </p>
              <p
                className={cn(
                  "text-xs leading-relaxed mt-0.5",
                  notice.severity === "critical" ? "text-red-700" : "text-amber-700",
                )}
              >
                {notice.body}
              </p>
            </div>
            <Link
              href={notice.ctaHref}
              className={cn(
                "shrink-0 px-3.5 py-1.5 text-white text-sm font-bold rounded-lg transition-colors active:scale-[.98]",
                notice.severity === "critical"
                  ? "bg-red-500 hover:bg-red-600"
                  : "bg-amber-500 hover:bg-amber-600",
              )}
            >
              {notice.ctaLabel} →
            </Link>
          </div>
        </div>
      )}

      {/* ── Trial countdown ──────────────────────────────────────────────── */}
      {/* The trial used to end with no warning and hard-redirect to /billing. */}
      {trial && (
        <div className={cn("border-b", trial.urgent ? "bg-red-50 border-red-200" : "bg-blue-50 border-blue-200")}>
          <div className="max-w-3xl mx-auto px-4 py-2.5 flex items-center justify-between gap-4">
            <p className={cn("text-sm font-medium", trial.urgent ? "text-red-800" : "text-blue-900")}>
              {trial.daysLeft === 1
                ? "Your free trial ends tomorrow"
                : `Your free trial ends in ${trial.daysLeft} days`}
              <span className={cn("ml-1.5 font-normal", trial.urgent ? "text-red-700" : "text-blue-700")}>
                — add a plan to keep your leads flowing.
              </span>
            </p>
            <Link
              href="/billing"
              className={cn(
                "shrink-0 px-3.5 py-1.5 text-white text-sm font-bold rounded-lg transition-colors active:scale-[.98]",
                trial.urgent ? "bg-red-500 hover:bg-red-600" : "bg-brand hover:bg-brand-dark",
              )}
            >
              Choose a plan →
            </Link>
          </div>
        </div>
      )}

      {/* ── Page content ─────────────────────────────────────────────────── */}
      <main className="max-w-3xl mx-auto px-4 pt-5 pb-20">
        {children}
      </main>
    </>
  );
}
