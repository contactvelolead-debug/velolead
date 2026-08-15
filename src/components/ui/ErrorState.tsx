"use client";

interface ErrorStateProps {
  title?:       string;
  description?: string;
  onRetry?:     () => void;
}

/** Full-section error with optional retry. */
export function ErrorState({
  title       = "Something went wrong",
  description = "Please try again. If this keeps happening, contact support.",
  onRetry,
}: ErrorStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
      <span className="text-4xl mb-3 select-none" aria-hidden>⚠️</span>
      <h3 className="text-base font-semibold text-ink mb-1">{title}</h3>
      {description && (
        <p className="text-sm text-gray-400 max-w-xs leading-relaxed mb-4">
          {description}
        </p>
      )}
      {onRetry && (
        <button
          onClick={onRetry}
          className="px-4 py-2 text-sm font-semibold bg-white border border-border rounded-lg text-ink hover:bg-canvas transition-colors min-h-[44px]"
        >
          Try again
        </button>
      )}
    </div>
  );
}
