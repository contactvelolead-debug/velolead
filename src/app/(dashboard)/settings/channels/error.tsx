"use client";
import { ErrorState } from "@/components/ui";

export default function ChannelsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load channels" description="Something went wrong." onRetry={reset} digest={error.digest} />;
}
