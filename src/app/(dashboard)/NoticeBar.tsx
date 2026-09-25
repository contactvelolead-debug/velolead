"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

export interface BarNotice {
  /** Stable id so a future "dismiss" has something to key on. */
  key:      string;
  tone:     "critical" | "warning" | "info";
  text:     string;
  ctaHref:  string;
  ctaLabel: string;
  /** Hidden while viewing an agency's client — it is about the AGENCY's org. */
  hideOnClientView?: boolean;
  /** Hidden on this route and below. The trial countdown is redundant on
   *  /billing, where the page itself is the call to action. */
  hideOn?: string;
}

const TONE = {
  critical: { bar: "bg-red-50 border-red-200",     text: "text-red-800",   link: "text-red-700 hover:text-red-900",     dot: "bg-red-500"   },
  warning:  { bar: "bg-amber-50 border-amber-200", text: "text-amber-900", link: "text-amber-800 hover:text-amber-950", dot: "bg-amber-500" },
  info:     { bar: "bg-blue-50 border-blue-200",   text: "text-blue-900",  link: "text-blue-800 hover:text-blue-950",   dot: "bg-blue-500"  },
} as const;

/**
 * Every top-of-page notice, as slim single lines.
 *
 * Three could stack — an expired Facebook connection, the setup notice and the
 * trial countdown — each a full card with its own heading, body paragraph and
 * solid button. On a fresh account two of them were always showing, so the first
 * third of every screen was warnings and the actual page started below the fold.
 * It read as a broken app rather than a new one.
 *
 * Nothing is dropped, because each line is genuinely worth knowing. They are
 * just one line each now: dot, sentence, inline action. Same information at
 * roughly a third of the height.
 *
 * Suppression lives here rather than in the server layout for the same reason
 * SetupNotice's does: /agency and /agency/client/… share that layout, so it is
 * served from the router cache holding whatever pathname it first rendered
 * under, and a click between them would not re-evaluate it.
 */
export function NoticeBar({ notices }: { notices: BarNotice[] }) {
  const pathname = usePathname();
  const isClientView = pathname.startsWith("/agency/client/");

  const visible = notices.filter((n) => {
    if (n.hideOnClientView && isClientView) return false;
    if (n.hideOn && (pathname === n.hideOn || pathname.startsWith(n.hideOn + "/"))) return false;
    return true;
  });
  if (visible.length === 0) return null;

  return (
    <div className="border-b border-border">
      {visible.map((n) => {
        const tone = TONE[n.tone];
        return (
          <div key={n.key} className={cn("border-b last:border-b-0", tone.bar)}>
            <div className="max-w-3xl mx-auto px-4 py-2 flex items-center gap-2.5 text-sm">
              <span className={cn("shrink-0 w-1.5 h-1.5 rounded-full", tone.dot)} aria-hidden />
              <p className={cn("min-w-0 flex-1 truncate sm:whitespace-normal", tone.text)}>
                {n.text}
              </p>
              <Link
                href={n.ctaHref}
                className={cn("shrink-0 font-semibold underline underline-offset-2 transition-colors", tone.link)}
              >
                {n.ctaLabel}
              </Link>
            </div>
          </div>
        );
      })}
    </div>
  );
}
