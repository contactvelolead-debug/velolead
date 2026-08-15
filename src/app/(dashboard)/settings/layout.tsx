import Link from "next/link";
import { headers } from "next/headers";
import { cn } from "@/lib/cn";

// Settings sub-navigation. Active tab derived from the middleware-injected
// x-pathname header (same mechanism the dashboard layout uses).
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

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const pathname = headers().get("x-pathname") ?? "";

  return (
    <div className="space-y-5">
      {/* Sub-nav — horizontally scrollable on mobile */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar -mx-1 px-1 pb-1 border-b border-border">
        {TABS.map(({ href, label }) => {
          const active = pathname === href || pathname.startsWith(href + "/");
          return (
            <Link
              key={href}
              href={href}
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

      {children}
    </div>
  );
}
