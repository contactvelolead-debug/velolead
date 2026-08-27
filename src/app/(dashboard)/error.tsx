"use client";
import { ErrorState } from "@/components/ui";

/**
 * Catch-all for any dashboard page that has no error boundary of its own.
 *
 * Without this, a failure in (say) /insights bubbles to the root boundary, which
 * replaces the ENTIRE page — nav included — so the owner is left on a dead screen
 * with no way back except the browser's back button. Catching it here keeps the
 * dashboard shell and its navigation intact, and offers a retry.
 */
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorState
      title="Something went wrong"
      description={error.message || "This page couldn't load. Your leads and data are unaffected."}
      onRetry={reset}
    />
  );
}
