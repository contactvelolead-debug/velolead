"use client";

interface ErrorStateProps {
  title?:       string;
  description?: string;
  onRetry?:     () => void;
  /**
   * Next.js error digest. Production hides the real message from the browser for
   * safety, but it logs the same digest server-side — so showing it is the only
   * way an owner (or you, over the phone) can point at the exact failure instead
   * of reporting an unhelpful "something went wrong".
   */
  digest?:      string;
}

/** Full-section error with optional retry. */
export function ErrorState({
  title       = "Something went wrong",
  description = "Please try again. If this keeps happening, contact support.",
  onRetry,
  digest,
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
      {digest && (
        <p className="text-xs text-gray-400 mb-4 font-mono select-all">
          Error code: {digest}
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
