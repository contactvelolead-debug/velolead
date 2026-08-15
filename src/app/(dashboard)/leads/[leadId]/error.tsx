"use client";
import { ErrorState } from "@/components/ui";

export default function LeadDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorState
      title="Couldn't load lead"
      description={error.message || "Something went wrong loading this lead."}
      onRetry={reset}
    />
  );
}
