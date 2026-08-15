"use client";

import { useState, useTransition } from "react";
import { cancelSubscription } from "./actions";
import { Button } from "@/components/ui";

export function CancelButton() {
  const [result, setResult] = useState<{ ok?: boolean; error?: string } | null>(null);
  const [isPending, start]  = useTransition();

  function handleCancel() {
    if (!confirm("Cancel your subscription? Access continues until the end of the current billing period.")) return;
    setResult(null);
    start(async () => {
      const r = await cancelSubscription();
      setResult(r);
    });
  }

  if (result?.ok) {
    return (
      <p className="text-sm text-gray-500">
        Cancellation requested — your plan stays active until the period ends. Refresh shortly to see the updated status.
      </p>
    );
  }

  return (
    <div className="space-y-1.5">
      <Button variant="danger" size="sm" onClick={handleCancel} loading={isPending}>
        Cancel subscription
      </Button>
      {result?.error && <p className="text-xs text-hot">{result.error}</p>}
    </div>
  );
}
