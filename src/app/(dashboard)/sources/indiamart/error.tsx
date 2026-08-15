"use client";
import { ErrorState } from "@/components/ui";

export default function IndiaMartError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load IndiaMART settings" description="Something went wrong." onRetry={reset} />;
}
