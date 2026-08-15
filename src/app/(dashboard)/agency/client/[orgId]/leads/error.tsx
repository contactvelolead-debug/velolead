"use client";
import { ErrorState } from "@/components/ui";

export default function ClientLeadsError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState title="Couldn't load client leads" description="Something went wrong." onRetry={reset} />;
}
