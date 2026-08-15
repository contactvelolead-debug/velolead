"use client";
import { ErrorState } from "@/components/ui";

export default function ChannelsError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load channels" description="Something went wrong." onRetry={reset} />;
}
