import { cn } from "@/lib/cn";

export interface TableColumn<T = Record<string, unknown>> {
  key:     string;
  label:   string;
  align?:  "left" | "right" | "center";
  render?: (row: T, index: number) => React.ReactNode;
  width?:  string; // e.g. "w-32"
}

interface TableProps<T extends Record<string, unknown>> {
  columns:     TableColumn<T>[];
  rows:        T[];
  emptyLabel?: string;
  emptyIcon?:  string;
  className?:  string;
}

const ALIGN = {
  left:   "text-left",
  right:  "text-right",
  center: "text-center",
} satisfies Record<string, string>;

/** Full-width table with sticky header, row hover, and empty state. */
export function Table<T extends Record<string, unknown>>({
  columns,
  rows,
  emptyLabel = "No data",
  emptyIcon  = "—",
  className,
}: TableProps<T>) {
  return (
    <div className={cn("overflow-x-auto rounded-xl border border-border bg-white shadow-card", className)}>
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="border-b border-border bg-canvas">
            {columns.map((col) => (
              <th
                key={col.key}
                className={cn(
                  "px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide",
                  ALIGN[col.align ?? "left"],
                  col.width,
                )}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>

        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length}
                className="px-4 py-10 text-center text-gray-400"
              >
                <span className="text-2xl block mb-1">{emptyIcon}</span>
                {emptyLabel}
              </td>
            </tr>
          ) : (
            rows.map((row, i) => (
              <tr
                key={i}
                className="border-b border-gray-50 last:border-0 hover:bg-gray-50/60 transition-colors"
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn("px-4 py-3 text-ink", ALIGN[col.align ?? "left"], col.width)}
                  >
                    {col.render
                      ? col.render(row, i)
                      : String(row[col.key] ?? "—")}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
