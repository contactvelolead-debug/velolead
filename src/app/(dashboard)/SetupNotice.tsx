"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

export interface SetupNoticeData {
  severity: "critical" | "warning" | string;
  title:    string;
  body:     string;
  ctaHref:  string;
  ctaLabel: string;
}

/**
 * The agency's own setup banner, hidden while viewing one of its CLIENTS.
 *
 * This decision used to live in the server layout, off the x-pathname header:
 *
 *     const isClientView = pathname.startsWith("/agency/client/");
 *
 * That is correct on a fresh page load and wrong on every click. /agency and
 * /agency/client/[orgId]/… share this layout, so a client-side navigation between
 * them re-renders only the page below it — the layout is served from the router
 * cache with whatever pathname it was FIRST rendered under. Clicking "View →"
 * from the agency list therefore carried the agency's own banner onto the client
 * page, where "WhatsApp isn't connected yet" reads as a statement about that
 * client's WhatsApp and sends the reader to the agency's own channel settings.
 *
 * usePathname() re-evaluates on every navigation, cached layout or not, so the
 * banner tracks the URL the person is actually looking at. The notice DATA is
 * still resolved on the server; only whether to show it is decided here.
 */
export function SetupNotice({ notice }: { notice: SetupNoticeData | null }) {
  const pathname = usePathname();
  if (!notice) return null;
  // Client pages carry the client's own checklist instead — see ClientSetupCard.
  if (pathname.startsWith("/agency/client/")) return null;

  const critical = notice.severity === "critical";

  return (
    <div className={cn("border-b", critical ? "bg-red-50 border-red-200" : "bg-amber-50 border-amber-200")}>
      <div className="max-w-3xl mx-auto px-4 py-2.5 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className={cn("text-sm font-semibold", critical ? "text-red-800" : "text-amber-800")}>
            {critical ? "⚠" : "⏳"} {notice.title}
          </p>
          <p className={cn("text-xs leading-relaxed mt-0.5", critical ? "text-red-700" : "text-amber-700")}>
            {notice.body}
          </p>
        </div>
        <Link
          href={notice.ctaHref}
          className={cn(
            "shrink-0 px-3.5 py-1.5 text-white text-sm font-bold rounded-lg transition-colors active:scale-[.98]",
            critical ? "bg-red-500 hover:bg-red-600" : "bg-amber-500 hover:bg-amber-600",
          )}
        >
          {notice.ctaLabel} →
        </Link>
      </div>
    </div>
  );
}
