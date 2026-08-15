"use client";
import { ErrorState } from "@/components/ui";

export default function OfferingsSettingsError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load offerings" description="Something went wrong." onRetry={reset} />;
}
