"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/**
 * The overflow half of the top nav.
 *
 * Nine links did not fit a 768px bar. They used to scroll horizontally, which
 * hid Billing entirely — a customer could not reach the page that takes money.
 * The fix at the time was to let them WRAP, which reached everything but turned
 * the header into two ragged rows: the single strongest signal that this was an
 * unfinished product rather than one an agency should put its clients on.
 *
 * So: the five destinations someone opens daily stay on the bar, and the four
 * they touch while setting up live here. Billing is deliberately the first item,
 * because the reason the scrolling version was wrong was that Billing was the
 * thing that disappeared.
 */
export function NavMore({ links }: { links: ReadonlyArray<{ href: string; label: string }> }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const activeHere = links.some((l) => pathname === l.href || pathname.startsWith(l.href + "/"));

  // Close on outside click and on Escape — a menu you cannot dismiss is worse
  // than no menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Navigating away must close it; with client-side routing the component is
  // never unmounted, so nothing else would.
  useEffect(() => { setOpen(false); }, [pathname]);

  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cn(
          "px-3 py-1.5 rounded-lg text-sm whitespace-nowrap transition-all flex items-center gap-1",
          activeHere
            ? "bg-brand text-white font-semibold shadow-sm"
            : open
            ? "bg-brand-wash text-brand font-semibold"
            : "text-muted font-medium hover:text-ink hover:bg-brand-wash",
        )}
      >
        More
        <span className={cn("text-[10px] transition-transform", open && "rotate-180")} aria-hidden>▾</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1.5 min-w-[170px] bg-white border border-border rounded-xl shadow-card-hover py-1.5 z-30"
        >
          {links.map(({ href, label }) => {
            const active = pathname === href || pathname.startsWith(href + "/");
            return (
              <Link
                key={href}
                href={href}
                role="menuitem"
                className={cn(
                  "block px-3.5 py-2 text-sm transition-colors",
                  active ? "text-brand font-semibold bg-brand-wash" : "text-muted hover:bg-brand-wash hover:text-ink",
                )}
              >
                {label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
