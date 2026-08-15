"use client";
import { ErrorState } from "@/components/ui";

export default function WhatsAppCommandsError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load commands reference" description="Something went wrong." onRetry={reset} />;
}
