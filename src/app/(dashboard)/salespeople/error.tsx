"use client";
import { ErrorState } from "@/components/ui";

export default function SalespeopleError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load team" description="Something went wrong loading team performance." onRetry={reset} digest={error.digest} />;
}
