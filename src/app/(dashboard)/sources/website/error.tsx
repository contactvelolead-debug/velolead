"use client";
import { ErrorState } from "@/components/ui";

export default function WebsiteSourceError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load website source" description="Something went wrong." onRetry={reset} digest={error.digest} />;
}
