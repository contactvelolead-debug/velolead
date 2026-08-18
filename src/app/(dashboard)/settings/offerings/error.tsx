"use client";
import { ErrorState } from "@/components/ui";

export default function OfferingsSettingsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load offerings" description="Something went wrong." onRetry={reset} digest={error.digest} />;
}
