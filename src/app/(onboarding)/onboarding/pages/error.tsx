"use client";
import { ErrorState } from "@/components/ui";

export default function PagesError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load pages" description="Please restart the Facebook connect flow." onRetry={reset} />;
}
