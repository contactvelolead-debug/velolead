"use client";
import { ErrorState } from "@/components/ui";

export default function AnalyticsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load analytics" description="Something went wrong loading your stats." onRetry={reset} digest={error.digest} />;
}
