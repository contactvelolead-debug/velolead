import { cn } from "@/lib/cn";

type Trend = "up" | "down" | "flat";

interface StatCardProps {
  label:      string;
  value:      string;
  /** Secondary line — trend delta or date range */
  sub?:       string;
  trend?:     Trend;
  className?: string;
}

const trendStyles: Record<Trend, { color: string; icon: string }> = {
  up:   { color: "text-valid", icon: "↑" },
  down: { color: "text-hot",   icon: "↓" },
  flat: { color: "text-muted", icon: "→" },
};

/** Large number KPI tile. */
export function StatCard({ label, value, sub, trend, className }: StatCardProps) {
  const ts = trend ? trendStyles[trend] : null;
  return (
    <div
      className={cn(
        "bg-white border border-border rounded-xl shadow-card p-4 text-center",
        className,
      )}
    >
      <p className="text-3xl font-extrabold text-ink leading-none tracking-tight">
        {value}
      </p>
      <p className="mt-2 text-[11px] font-bold text-muted uppercase tracking-wider">
        {label}
      </p>
      {(sub || ts) && (
        <p className={cn("mt-1 text-xs font-medium", ts?.color ?? "text-muted")}>
          {ts && <span aria-hidden>{ts.icon} </span>}
          {sub}
        </p>
      )}
    </div>
  );
}
