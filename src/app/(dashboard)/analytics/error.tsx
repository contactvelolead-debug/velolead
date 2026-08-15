"use client";
import { ErrorState } from "@/components/ui";

export default function AnalyticsError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load analytics" description="Something went wrong loading your stats." onRetry={reset} />;
}
