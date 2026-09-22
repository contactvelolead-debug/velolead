"use client";

import { useState, useTransition } from "react";
import { sendTestMessage } from "./actions";
import { Input, Button } from "@/components/ui";

type ChannelKey = "whatsapp" | "email";

interface Props {
  channelKey:  ChannelKey;
  placeholder: string;
  disabled:    boolean;
  inputType?:  string;
  /** Set when an agency is testing one of ITS client businesses. */
  targetOrgId?: string;
  /**
   * What to do first, when there is nothing to test yet. This used to read
   * "set its environment variables" — instructions for a developer, shown to a
   * business owner who cannot act on them and has no idea what it means.
   */
  disabledHint?: string;
}

export function TestChannel({ channelKey, placeholder, disabled, inputType = "text", targetOrgId, disabledHint }: Props) {
  const [dest,   setDest]   = useState("");
  const [result, setResult] = useState<{ ok?: boolean; error?: string } | null>(null);
  const [isPending, start]  = useTransition();

  function handleTest() {
    if (!dest.trim() || isPending) return;
    setResult(null);
    start(async () => {
      const r = await sendTestMessage(channelKey, dest.trim(), targetOrgId);
      setResult(r);
    });
  }

  if (disabled) {
    return (
      <p className="text-xs text-gray-500">
        {disabledHint ?? "Nothing to test yet — finish setting this up first."}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-end gap-2">
        <Input
          type={inputType}
          value={dest}
          onChange={(e) => setDest(e.target.value)}
          placeholder={placeholder}
          disabled={isPending}
          className="flex-1"
        />
        <Button variant="secondary" size="md" onClick={handleTest} loading={isPending}>
          Send test
        </Button>
      </div>
      {result?.ok && (
        <p className="text-xs text-valid font-medium">✓ Test message sent — check the destination.</p>
      )}
      {result?.error && (
        <p className="text-xs text-hot">{result.error}</p>
      )}
    </div>
  );
}
