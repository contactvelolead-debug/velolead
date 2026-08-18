"use client";
import { ErrorState } from "@/components/ui";

export default function BillingError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load billing" description="Something went wrong loading your subscription." onRetry={reset} digest={error.digest} />;
}
