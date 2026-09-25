import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { resolveBillingState } from "@/core/billing/billingScope";
import { getOrgSetupStatus } from "@/core/org/setupStatus";
import { cn } from "@/lib/cn";
import { NoticeBar, type BarNotice } from "./NoticeBar";
import { NavMore } from "./NavMore";
import { LogoMark } from "@/components/ui/LogoMark";

// What someone opens day to day stays on the bar; what they touch while setting
// up moves into "More". Nine links wrapped the header onto two ragged rows,
// which read as an unfinished product — see NavMore for the full history.
const NAV_LINKS = [
  { href: "/insights",        label: "Dashboard"},
  { href: "/leads",           label: "Leads"    },
  { href: "/sources",         label: "Sources"  },
  { href: "/analytics",       label: "Analytics"},
  { href: "/agency",          label: "Agency"   },
] as const;

const NAV_MORE = [
  // Billing first: it is the link that vanished in the scrolling version.
  { href: "/billing",         label: "Billing"  },
  { href: "/salespeople",     label: "Team"     },
  { href: "/settings/routing",label: "Routing"  },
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

  // Suppressing the agency's own banner on a client page is decided INSIDE
  // SetupNotice, from usePathname(). It cannot be decided here: this layout is
  // shared by /agency and /agency/client/…, so a click between them reuses the
  // cached layout and `pathname` stays whatever it was on first render.

  return (
    <>
      {/* ── Sticky top bar ───────────────────────────────────────────────── */}
      {/* The bar is WIDER than the page content on purpose. Both were max-w-3xl,
          which pinned the wordmark to the text column and left it floating in
          the middle of the screen; a product's name belongs at the edge of its
          chrome, not indented to match a paragraph. Content stays narrow. */}
      <nav className="sticky top-0 z-20 bg-white/85 backdrop-blur-md shadow-nav">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex min-h-14 items-center gap-1 py-1.5">

          {/* Wordmark */}
          <Link
            href="/dashboard"
            className="shrink-0 mr-4 flex items-center gap-2 group"
          >
            {/* The real mark, not a lettered tile — it is the same drawing the
                browser tab is showing two centimetres above it. */}
            <LogoMark className="w-[22px] h-[22px] text-brand group-hover:text-brand-dark transition-colors" />
            <span className="font-extrabold text-[1.05rem] text-ink tracking-tightest group-hover:text-brand transition-colors">
              Velolead
            </span>
          </Link>

          {/* Nav links — WRAPPING, not scrolling.
              These used to sit in an overflow-x-auto strip with the scrollbar
              hidden. Nine links do not fit in a 768px bar, so Agency, Billing
              and Settings scrolled out of sight with nothing on screen to say
              they existed: a customer could not reach Billing at all, which
              means they could not subscribe. Wrapping costs a slightly taller
              header on narrow screens and makes every destination reachable,
              which is the trade worth making for the page that takes money. */}
          <div className="flex-1 flex items-center gap-0.5 min-w-0 px-1">
            {NAV_LINKS.map(({ href, label }) => {
              const active = pathname === href || pathname.startsWith(href + "/");
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    "shrink-0 px-3 py-1.5 rounded-lg text-sm whitespace-nowrap transition-all",
                    active
                      ? "bg-brand text-white font-semibold shadow-sm"
                      : "text-muted font-medium hover:text-ink hover:bg-brand-wash",
                  )}
                >
                  {label}
                </Link>
              );
            })}
            <NavMore links={NAV_MORE} />
          </div>

          {/* Right: org name + avatar */}
          <div className="flex items-center gap-2.5 ml-2 shrink-0">
            <span className="hidden sm:block text-xs font-medium text-muted max-w-[140px] truncate">
              {org.name}
            </span>
            <UserButton afterSignOutUrl="/sign-in" />
          </div>
        </div>
      </nav>

      {/* ── Notices ──────────────────────────────────────────────────────── */}
      {/* One slim line each instead of three stacked cards. NoticeBar also owns
          the "hide the agency's own notice on a client page" rule, because this
          layout is cached across that navigation and cannot decide it. */}
      <NoticeBar
        notices={[
          staleSource && {
            key: "reconnect", tone: "critical" as const,
            text: "Your Facebook connection has expired — leads are paused.",
            ctaHref: "/sources", ctaLabel: "Reconnect",
          },
          setup.notice && {
            key: "setup",
            tone: setup.notice.severity === "critical" ? ("critical" as const) : ("warning" as const),
            text: `${setup.notice.title} — ${setup.notice.body}`,
            ctaHref: setup.notice.ctaHref, ctaLabel: setup.notice.ctaLabel,
            hideOnClientView: true,
          },
          trial && {
            key: "trial",
            tone: trial.urgent ? ("critical" as const) : ("info" as const),
            text: (trial.daysLeft === 1
              ? "Your free trial ends tomorrow"
              : `Your free trial ends in ${trial.daysLeft} days`) + " — add a plan to keep your leads flowing.",
            ctaHref: "/billing", ctaLabel: "Choose a plan",
          },
        ].filter(Boolean) as BarNotice[]}
      />

      {/* ── Page content ─────────────────────────────────────────────────── */}
      <main className="max-w-3xl mx-auto px-4 pt-5 pb-20">
        {children}
      </main>
    </>
  );
}
