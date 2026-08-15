"use client";
import { ErrorState } from "@/components/ui";

export default function AgencyError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load agency" description="Something went wrong loading your clients." onRetry={reset} />;
}
