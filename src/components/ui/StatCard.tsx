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
  flat: { color: "text-gray-400", icon: "→" },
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
      <p className="mt-2 text-[11px] font-semibold text-gray-400 uppercase tracking-wide">
        {label}
      </p>
      {(sub || ts) && (
        <p className={cn("mt-1 text-xs", ts?.color ?? "text-gray-400")}>
          {ts && <span aria-hidden>{ts.icon} </span>}
          {sub}
        </p>
      )}
    </div>
  );
}
