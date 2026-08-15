"use client";
import { ErrorState } from "@/components/ui";

export default function OnboardingError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Onboarding error" description="Something went wrong. Please try again." onRetry={reset} />;
}
