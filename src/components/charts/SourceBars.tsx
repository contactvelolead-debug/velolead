"use client";

import { cn } from "@/lib/cn";

export interface SourceBarItem {
  label: string;
  value: number;
}

interface SourceBarsProps {
  items: SourceBarItem[];
  className?: string;
}

/** Zero-dependency horizontal bar list. Pure presentational — data via props. */
export function SourceBars({ items, className }: SourceBarsProps) {
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const max = sorted[0]?.value ?? 0;

  if (max === 0) {
    return (
      <p className={cn("text-xs text-gray-400", className)}>No sources yet</p>
    );
  }

  return (
    <ul className={cn("space-y-2.5", className)}>
      {sorted.map((item) => (
        <li key={item.label} className="flex items-center gap-3">
          <span className="w-28 shrink-0 text-xs text-gray-500 truncate" title={item.label}>
            {item.label}
          </span>
          <span className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
            <span
              className="block h-full bg-brand rounded-full transition-all duration-500 ease-out"
              style={{ width: `${(item.value / max) * 100}%` }}
            />
          </span>
          <span className="w-8 shrink-0 text-right text-xs font-semibold text-ink tabular-nums">
            {item.value}
          </span>
        </li>
      ))}
    </ul>
  );
}
