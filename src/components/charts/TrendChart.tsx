"use client";

import { cn } from "@/lib/cn";

export interface TrendPoint {
  date: string; // "YYYY-MM-DD"
  leads: number;
  converted?: number;
}

interface TrendChartProps {
  /** Sparse daily points — missing days are filled with 0 */
  points: TrendPoint[];
  /** Continuous window length ending today */
  rangeDays?: number;
  className?: string;
}

// SVG geometry (viewBox units — scales to container width)
const BAR_W = 6;
const GAP = 4;
const H = 100;

// India has no DST, so a fixed offset is exact — the same constant the server,
// the booking slots and the billing month all use.
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * The IST day an instant falls in, as "YYYY-MM-DD".
 *
 * This read the VIEWER'S clock. The server buckets in IST, so any viewer outside
 * India — an agency owner travelling, anyone testing from abroad — asked for keys
 * that no bucket carried and saw a chart of zeros. Reading IST on both sides makes
 * the axis mean the same thing wherever it is opened.
 */
function istDateKey(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function shortDate(key: string): string {
  const [, m, d] = key.split("-").map(Number);
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${d} ${MONTHS[m - 1]}`;
}

/** Zero-dependency daily bar chart. Pure presentational — data via props. */
export function TrendChart({ points, rangeDays = 30, className }: TrendChartProps) {
  // Continuous x-axis: the last rangeDays ending today, zero-filled.
  const byDate = new Map(points.map((p) => [p.date, p]));
  const days: Array<{ key: string; leads: number; converted: number }> = [];
  for (let i = rangeDays - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = istDateKey(d);
    const p = byDate.get(key);
    days.push({ key, leads: p?.leads ?? 0, converted: p?.converted ?? 0 });
  }

  const max = Math.max(...days.map((d) => d.leads));
  if (max === 0) {
    return (
      <p className={cn("text-xs text-gray-400", className)}>No activity yet</p>
    );
  }

  const width = rangeDays * (BAR_W + GAP);
  const mid = days[Math.floor(days.length / 2)];

  return (
    <div className={cn("space-y-1.5", className)}>
      {/* Peak hint */}
      <p className="text-[11px] text-gray-400 text-right tabular-nums">peak {max}/day</p>

      <svg
        viewBox={`0 0 ${width} ${H}`}
        className="w-full"
        role="img"
        aria-label={`Daily leads over the last ${rangeDays} days, peaking at ${max} per day`}
      >
        {/* Subtle mid gridline + baseline */}
        <line x1="0" y1={H / 2} x2={width} y2={H / 2} stroke="currentColor" strokeWidth="1" className="text-gray-100" />
        <line x1="0" y1={H - 0.5} x2={width} y2={H - 0.5} stroke="currentColor" strokeWidth="1" className="text-gray-200" />

        {days.map((d, i) => {
          const x = i * (BAR_W + GAP) + GAP / 2;
          // Keep a 2-unit nub for nonzero days so they never vanish
          const h = d.leads > 0 ? Math.max((d.leads / max) * (H - 8), 2) : 0;
          const ch = d.converted > 0 ? Math.max((d.converted / max) * (H - 8), 2) : 0;
          return (
            <g key={d.key}>
              <title>{`${shortDate(d.key)}: ${d.leads} lead${d.leads === 1 ? "" : "s"}${d.converted ? `, ${d.converted} converted` : ""}`}</title>
              {/* Full-height hover target so empty days still show the tooltip */}
              <rect x={x - GAP / 2} y="0" width={BAR_W + GAP} height={H} fill="transparent" />
              {d.leads > 0 && (
                <rect
                  x={x} y={H - h} width={BAR_W} height={h} rx="1.5"
                  fill="currentColor"
                  className="text-brand/70 transition-all duration-500 ease-out"
                />
              )}
              {d.converted > 0 && (
                <rect
                  x={x} y={H - ch} width={BAR_W} height={ch} rx="1.5"
                  fill="currentColor"
                  className="text-brand-dark"
                />
              )}
            </g>
          );
        })}
      </svg>

      {/* X-axis date labels (HTML, so they never distort with the SVG) */}
      <div className="flex justify-between text-[11px] text-gray-400">
        <span>{shortDate(days[0].key)}</span>
        <span>{shortDate(mid.key)}</span>
        <span>{shortDate(days[days.length - 1].key)}</span>
      </div>
    </div>
  );
}
