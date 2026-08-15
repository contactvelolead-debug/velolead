"use client";
import { ErrorState } from "@/components/ui";

export default function WebsiteSourceError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load website source" description="Something went wrong." onRetry={reset} />;
}
