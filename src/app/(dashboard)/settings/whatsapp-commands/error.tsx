"use client";
import { ErrorState } from "@/components/ui";

export default function WhatsAppCommandsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState title="Couldn't load commands reference" description="Something went wrong." onRetry={reset} digest={error.digest} />;
}
