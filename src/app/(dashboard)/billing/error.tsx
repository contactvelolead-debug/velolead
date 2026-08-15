"use client";
import { ErrorState } from "@/components/ui";

export default function BillingError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load billing" description="Something went wrong loading your subscription." onRetry={reset} />;
}
