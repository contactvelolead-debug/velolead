"use client";
import { ErrorState } from "@/components/ui";

export default function AgencyError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load agency" description="Something went wrong loading your clients." onRetry={reset} digest={error.digest} />;
}
