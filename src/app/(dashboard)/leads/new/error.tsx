"use client";
import { ErrorState } from "@/components/ui";

export default function NewLeadError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load form" description="Something went wrong." onRetry={reset} digest={error.digest} />;
}
