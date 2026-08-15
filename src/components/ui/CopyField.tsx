"use client";

import { useState } from "react";
import { cn } from "@/lib/cn";

interface CopyFieldProps {
  value:      string;
  /** Shown in the field — defaults to `value` */
  display?:   string;
  mono?:      boolean;
  className?: string;
}

/** Read-only field with one-click copy. Used for ingestKeys, webhook URLs, embed snippets. */
export function CopyField({ value, display, mono = true, className }: CopyFieldProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className={cn("flex items-stretch gap-2", className)}>
      <div
        className={cn(
          "flex-1 min-w-0 px-3.5 py-2.5 bg-canvas border border-border rounded-lg",
          "text-sm text-ink truncate select-all",
          mono && "font-mono",
        )}
        title={value}
      >
        {display ?? value}
      </div>

      <button
        type="button"
        onClick={handleCopy}
        className={cn(
          "flex-shrink-0 px-4 py-2.5 rounded-lg text-sm font-semibold border min-h-[44px]",
          "transition-colors",
          copied
            ? "bg-green-50 border-green-200 text-green-700"
            : "bg-white border-border text-ink hover:bg-canvas",
        )}
      >
        {copied ? "Copied ✓" : "Copy"}
      </button>
    </div>
  );
}
