"use client";
import { ErrorState } from "@/components/ui";

export default function FollowUpsError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load follow-up settings" description="Something went wrong." onRetry={reset} />;
}
