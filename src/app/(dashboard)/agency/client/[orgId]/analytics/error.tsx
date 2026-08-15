"use client";
import { ErrorState } from "@/components/ui";

export default function ClientAnalyticsError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load client analytics" description="Something went wrong." onRetry={reset} />;
}
