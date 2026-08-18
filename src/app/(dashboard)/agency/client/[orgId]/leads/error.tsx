"use client";
import { ErrorState } from "@/components/ui";

export default function ClientLeadsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load client leads" description="Something went wrong." onRetry={reset} digest={error.digest} />;
}
