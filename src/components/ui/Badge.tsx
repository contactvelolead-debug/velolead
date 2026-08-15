import { cn } from "@/lib/cn";

export type BadgeVariant =
  | "hot" | "warm" | "cold" | "new"    // lead score
  | "valid" | "suspect" | "unknown"     // reachability
  | "active" | "halted" | "cancelled" | "pending-pay"  // billing
  | "blocked"                           // contact issue — auto-response did not go out
  | "neutral";                          // generic

const styles: Record<BadgeVariant, string> = {
  // Score
  hot:         "bg-red-50   text-red-700",
  warm:        "bg-amber-50 text-amber-700",
  cold:        "bg-gray-100 text-gray-600",
  new:         "bg-blue-50  text-blue-700",
  // Reachability
  valid:       "bg-green-50  text-green-700",
  suspect:     "bg-amber-50  text-amber-700",
  unknown:     "bg-gray-100  text-gray-500",
  // Billing / status
  active:      "bg-green-50  text-green-700",
  halted:      "bg-red-50    text-red-700",
  cancelled:   "bg-gray-100  text-gray-500",
  "pending-pay": "bg-amber-50 text-amber-700",
  // Contact issue
  blocked:     "bg-red-50    text-red-700",
  // Generic
  neutral:     "bg-gray-100 text-gray-600",
};

interface BadgeProps {
  variant?: BadgeVariant;
  /** Optional leading icon character / emoji */
  icon?: string;
  children: React.ReactNode;
  className?: string;
}

/** Small pill label with soft tinted background — not loud. */
export function Badge({ variant = "neutral", icon, children, className }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap",
        styles[variant],
        className,
      )}
    >
      {icon && <span aria-hidden>{icon}</span>}
      {children}
    </span>
  );
}
