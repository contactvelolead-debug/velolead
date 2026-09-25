import { cn } from "@/lib/cn";

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  /** Right-side slot — pass a Button or link */
  action?: React.ReactNode;
  className?: string;
}

/** Standardised page title + optional subtitle and action slot. */
export function PageHeader({ title, subtitle, action, className }: PageHeaderProps) {
  return (
    <div className={cn("flex items-start justify-between gap-4 mb-5", className)}>
      <div className="min-w-0">
        <h1 className="text-[1.375rem] font-extrabold text-ink leading-tight tracking-tightest">{title}</h1>
        {subtitle && (
          <p className="text-sm text-muted mt-1 leading-relaxed">{subtitle}</p>
        )}
      </div>
      {action && <div className="flex-shrink-0">{action}</div>}
    </div>
  );
}
