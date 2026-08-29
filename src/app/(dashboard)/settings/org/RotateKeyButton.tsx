"use client";

import { useState, useTransition } from "react";
import { rotateIngestKey } from "./actions";
import { CopyField, Button } from "@/components/ui";

export function RotateKeyButton(
  { currentKey, targetOrgId }: { currentKey: string; targetOrgId?: string },
) {
  const [key,     setKey]     = useState(currentKey);
  const [rotated, setRotated] = useState(false);
  const [error,   setError]   = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleRotate() {
    if (!confirm("Rotating the ingest key will break any existing webhooks pointing at the old key. Continue?")) return;
    setError(null);
    startTransition(async () => {
      const result = await rotateIngestKey(targetOrgId);
      if ("error" in result) { setError(result.error); return; }
      setKey(result.ingestKey);
      setRotated(true);
    });
  }

  return (
    <div className="space-y-2">
      <CopyField value={key} mono />
      {error && <p className="text-xs text-hot">{error}</p>}

      <div className="flex items-center gap-3 flex-wrap">
        <Button
          variant="secondary"
          size="sm"
          onClick={handleRotate}
          loading={isPending}
        >
          {rotated ? "Rotated ✓" : "Rotate key"}
        </Button>
        <p className="text-xs text-gray-400">
          Rotating invalidates the old key immediately.
          {rotated && <strong className="text-valid"> Update any webhooks now.</strong>}
        </p>
      </div>
    </div>
  );
}
