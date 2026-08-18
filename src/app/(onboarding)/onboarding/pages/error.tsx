"use client";
import { ErrorState } from "@/components/ui";

export default function PagesError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load pages" description="Please restart the Facebook connect flow." onRetry={reset} digest={error.digest} />;
}
