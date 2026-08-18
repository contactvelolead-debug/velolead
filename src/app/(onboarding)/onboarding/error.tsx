"use client";
import { ErrorState } from "@/components/ui";

export default function OnboardingError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Onboarding error" description="Something went wrong. Please try again." onRetry={reset} digest={error.digest} />;
}
