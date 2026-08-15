"use client";

import { ErrorState } from "@/components/ui";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorState
      title="Couldn't load dashboard"
      description={error.message || "Something went wrong. Please try again."}
      onRetry={reset}
    />
  );
}
