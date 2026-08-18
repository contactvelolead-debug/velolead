"use client";
import { ErrorState } from "@/components/ui";

export default function ClientAnalyticsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load client analytics" description="Something went wrong." onRetry={reset} digest={error.digest} />;
}
