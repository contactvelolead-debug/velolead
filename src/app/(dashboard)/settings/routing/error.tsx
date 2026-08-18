"use client";
import { ErrorState } from "@/components/ui";

export default function RoutingError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load routing settings" description="Something went wrong." onRetry={reset} digest={error.digest} />;
}
