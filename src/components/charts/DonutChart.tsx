"use client";

import { cn } from "@/lib/cn";

export interface DonutSegment {
  label: string;
  value: number;
  /** A text color class (e.g. "text-hot") — drives both the ring arc and the legend dot via currentColor. */
  colorClass: string;
}

interface DonutChartProps {
  segments: DonutSegment[];
  /** Small caption under the big total in the centre */
  centerLabel?: string;
  className?: string;
}

const R = 40;                       // radius in the 100×100 viewBox
const C = 2 * Math.PI * R;          // circumference
const STROKE = 12;

/** Zero-dependency SVG donut with legend. Pure presentational — data via props. */
export function DonutChart({ segments, centerLabel, className }: DonutChartProps) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);

  // Cumulative offsets so each arc starts where the previous ended.
  let cumulative = 0;
  const arcs = segments
    .filter((s) => s.value > 0)
    .map((s) => {
      const frac = s.value / total;
      const arc = { ...s, frac, offset: cumulative };
      cumulative += frac;
      return arc;
    });

  const ariaLabel =
    total === 0
      ? "Donut chart: no data"
      : `Donut chart: ${segments.map((s) => `${s.label} ${s.value}`).join(", ")}`;

  return (
    <div className={cn("flex items-center gap-5", className)}>
      {/* Ring */}
      <div className="relative w-32 shrink-0">
        <svg viewBox="0 0 100 100" className="w-full" role="img" aria-label={ariaLabel}>
          {/* Track (also the whole ring when empty) */}
          <circle
            cx="50" cy="50" r={R}
            fill="none" stroke="currentColor" strokeWidth={STROKE}
            className="text-gray-100"
          />
          {arcs.map((a) => (
            <circle
              key={a.label}
              cx="50" cy="50" r={R}
              fill="none"
              stroke="currentColor"
              strokeWidth={STROKE}
              strokeDasharray={`${a.frac * C} ${C}`}
              strokeDashoffset={-a.offset * C}
              transform="rotate(-90 50 50)"
              className={cn(
                "transition-[stroke-dasharray,stroke-dashoffset] duration-500 ease-out",
                a.colorClass,
              )}
            />
          ))}
        </svg>
        {/* Centre */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          {total === 0 ? (
            <p className="text-xs text-gray-400">No data</p>
          ) : (
            <>
              <p className="text-2xl font-extrabold text-ink leading-none tracking-tight">
                {total}
              </p>
              {centerLabel && (
                <p className="mt-1 text-[10px] font-semibold text-gray-400 uppercase tracking-wide">
                  {centerLabel}
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {/* Legend */}
      <ul className="flex-1 min-w-0 space-y-1.5">
        {segments.map((s) => (
          <li key={s.label} className="flex items-center gap-2 text-xs">
            <span
              aria-hidden
              className={cn("w-2.5 h-2.5 rounded-full bg-current shrink-0", s.colorClass)}
            />
            <span className="text-gray-500 truncate">{s.label}</span>
            <span className="ml-auto font-semibold text-ink tabular-nums">{s.value}</span>
            <span className="w-9 text-right text-gray-400 tabular-nums">
              {total > 0 ? `${Math.round((s.value / total) * 100)}%` : "—"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
