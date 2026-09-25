"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { NavMore } from "./NavMore";

export interface NavItem { href: string; label: string }

/**
 * The primary nav row, highlighting whichever page you are actually on.
 *
 * This used to be rendered by the server layout from the x-pathname header, and
 * it was wrong for the same reason the setup banner was: every page under
 * (dashboard) shares that layout, so a client-side navigation re-renders only
 * the page beneath it and the layout is served from the router cache still
 * holding the pathname it FIRST rendered under. Clicking Dashboard → Sources
 * left "Dashboard" lit and "Sources" plain — the nav pointed at the wrong page
 * for the rest of the session, until something forced a hard load.
 *
 * NavMore never had the bug, because it was a client component from the start.
 * That is the rule for this layout: anything that depends on the current URL
 * reads it with usePathname(), never from the server.
 */
export function NavLinks({ primary, more }: { primary: readonly NavItem[]; more: readonly NavItem[] }) {
  const pathname = usePathname();

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");

  return (
    <div className="flex-1 flex items-center gap-0.5 min-w-0 px-1">
      {primary.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={isActive(href) ? "page" : undefined}
          className={cn(
            "shrink-0 px-3 py-1.5 rounded-lg text-sm whitespace-nowrap transition-all",
            isActive(href)
              ? "bg-brand text-white font-semibold shadow-sm"
              : "text-muted font-medium hover:text-ink hover:bg-brand-wash",
          )}
        >
          {label}
        </Link>
      ))}
      <NavMore links={more} />
    </div>
  );
}
