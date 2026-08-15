"use client";
import { ErrorState } from "@/components/ui";

export default function NewLeadError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load form" description="Something went wrong." onRetry={reset} />;
}
