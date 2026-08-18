"use client";
import { ErrorState } from "@/components/ui";

export default function SourcesError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load sources" description="Something went wrong loading your connected sources." onRetry={reset} digest={error.digest} />;
}
