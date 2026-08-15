"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/reportError";

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportError(error, { boundary: "root", digest: error.digest });
  }, [error]);

  return (
    <div className="min-h-screen bg-canvas font-sans flex flex-col items-center justify-center px-4 text-center">
      <span className="text-5xl mb-4" aria-hidden>⚠️</span>
      <h1 className="text-2xl font-extrabold text-ink">Something went wrong</h1>
      <p className="mt-2 text-sm text-gray-500 max-w-xs">
        An unexpected error occurred. Please try again — if it persists, contact{" "}
        <a href="mailto:support@velolead.in" className="text-brand hover:underline">support@velolead.in</a>.
      </p>
      {error.digest && (
        <p className="mt-2 text-xs text-gray-300 font-mono">ref: {error.digest}</p>
      )}
      <button
        onClick={reset}
        className="mt-6 inline-flex items-center justify-center min-h-[44px] px-5 rounded-lg bg-brand hover:bg-brand-dark text-white text-sm font-bold transition-colors"
      >
        Try again
      </button>
    </div>
  );
}
