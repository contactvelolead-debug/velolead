"use client";

import { cn } from "@/lib/cn";

export interface FunnelStage {
  label: string;
  value: number;
}

interface FunnelChartProps {
  /** Ordered top→bottom, e.g. Leads → Contacted → Replied → Qualified → Converted */
  stages: FunnelStage[];
  className?: string;
}

// First stage full-strength, later stages progressively lighter (static class
// literals so Tailwind's JIT sees them).
const FILLS = ["bg-brand", "bg-brand/80", "bg-brand/65", "bg-brand/50", "bg-brand/40"];

/** Zero-dependency horizontal funnel. Pure presentational — data via props. */
export function FunnelChart({ stages, className }: FunnelChartProps) {
  const top = stages[0]?.value ?? 0;

  if (top === 0) {
    return (
      <p className={cn("text-xs text-gray-400", className)}>No leads yet</p>
    );
  }

  return (
    <ul className={cn("space-y-2.5", className)}>
      {stages.map((stage, i) => {
        const widthPct = (stage.value / top) * 100;
        const prev = i > 0 ? stages[i - 1].value : null;
        const dropPct =
          prev != null && prev > 0
            ? Math.round((1 - stage.value / prev) * 100)
            : null;

        return (
          <li key={stage.label} className="flex items-center gap-3">
            <span className="w-24 shrink-0 text-xs text-gray-500 truncate" title={stage.label}>
              {stage.label}
            </span>
            <span className="flex-1 h-5 bg-gray-100 rounded-md overflow-hidden">
              <span
                className={cn(
                  "block h-full rounded-md transition-all duration-500 ease-out",
                  FILLS[Math.min(i, FILLS.length - 1)],
                )}
                // Keep a sliver visible for tiny-but-nonzero stages
                style={{ width: `${stage.value > 0 ? Math.max(widthPct, 2) : 0}%` }}
              />
            </span>
            <span className="w-8 shrink-0 text-right text-xs font-semibold text-ink tabular-nums">
              {stage.value}
            </span>
            <span className="w-12 shrink-0 text-right text-[11px] text-gray-400 tabular-nums">
              {dropPct == null ? "" : dropPct > 0 ? `−${dropPct}%` : dropPct === 0 ? "0%" : `+${-dropPct}%`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
