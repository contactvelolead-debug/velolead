"use client";
import { ErrorState } from "@/components/ui";

export default function LeadsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorState
      title="Couldn't load leads"
      description={error.message || "Something went wrong loading your leads."}
      onRetry={reset}
    />
  );
}
