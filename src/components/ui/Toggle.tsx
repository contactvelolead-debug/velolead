"use client";

import { useState } from "react";
import { cn } from "@/lib/cn";

interface ToggleProps {
  defaultChecked?: boolean;
  checked?:        boolean;
  onChange?:       (checked: boolean) => void;
  label?:          string;
  hint?:           string;
  disabled?:       boolean;
  name?:           string;
}

/** Accessible on/off toggle switch — mobile-friendly tap target. */
export function Toggle({
  defaultChecked,
  checked: controlledChecked,
  onChange,
  label,
  hint,
  disabled,
  name,
}: ToggleProps) {
  const [internal, setInternal] = useState(defaultChecked ?? false);
  const on = controlledChecked ?? internal;

  function toggle() {
    if (disabled) return;
    const next = !on;
    setInternal(next);
    onChange?.(next);
  }

  return (
    <label
      className={cn(
        "flex items-start gap-3 cursor-pointer",
        disabled && "opacity-50 cursor-not-allowed",
      )}
    >
      {/* Hidden checkbox for form submission */}
      {name && (
        <input type="hidden" name={name} value={on ? "on" : "off"} />
      )}

      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={disabled}
        onClick={toggle}
        className={cn(
          "relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
          on ? "bg-brand" : "bg-gray-300",
        )}
      >
        <span
          className={cn(
            "inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-sm transition-transform",
            on ? "translate-x-[22px]" : "translate-x-[3px]",
          )}
        />
      </button>

      {(label || hint) && (
        <div className="mt-0.5">
          {label && <span className="text-sm text-ink">{label}</span>}
          {hint  && <p className="text-xs text-gray-400 mt-0.5">{hint}</p>}
        </div>
      )}
    </label>
  );
}
