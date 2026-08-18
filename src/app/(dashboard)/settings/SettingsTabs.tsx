"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

/**
 * Settings sub-navigation.
 *
 * A CLIENT component on purpose. The layout used to read the middleware-injected
 * x-pathname header, but a Next.js layout is NOT re-rendered when you navigate
 * between routes that share it — so headers() kept returning whichever page was
 * server-rendered first, and the underline stayed stuck on that tab no matter
 * where you actually were.
 *
 * usePathname() re-renders on every client navigation, so the active tab is
 * always the page you are on.
 */
const TABS = [
  { href: "/settings/org",               label: "Organisation"     },
  { href: "/settings/offerings",         label: "Offerings"        },
  { href: "/settings/channels",          label: "Channels"         },
  { href: "/settings/follow-ups",        label: "Follow-ups"       },
  { href: "/settings/nudges",            label: "Reminders"        },
  { href: "/settings/booking",           label: "Booking"          },
  { href: "/settings/routing",           label: "Routing"          },
  { href: "/settings/whatsapp-commands", label: "WhatsApp commands"},
] as const;

export function SettingsTabs() {
  const pathname = usePathname() ?? "";

  return (
    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar -mx-1 px-1 pb-1 border-b border-border">
      {TABS.map(({ href, label }) => {
        const active = pathname === href || pathname.startsWith(href + "/");
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "shrink-0 px-3 py-2 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors",
              active
                ? "border-brand text-brand font-semibold"
                : "border-transparent text-gray-500 hover:text-ink",
            )}
          >
            {label}
          </Link>
        );
      })}
    </div>
  );
}
