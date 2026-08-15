interface EmptyStateProps {
  icon?:        string;
  title:        string;
  description?: string;
  /** Optional CTA — pass a Button */
  action?:      React.ReactNode;
}

/** Used when a list or section has no data. */
export function EmptyState({
  icon        = "📭",
  title,
  description,
  action,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
      <span className="text-4xl mb-3 select-none" aria-hidden>{icon}</span>
      <h3 className="text-base font-semibold text-ink mb-1">{title}</h3>
      {description && (
        <p className="text-sm text-gray-400 max-w-xs leading-relaxed mb-4">
          {description}
        </p>
      )}
      {action && <div>{action}</div>}
    </div>
  );
}
