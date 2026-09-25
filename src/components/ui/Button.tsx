"use client";

import { cn } from "@/lib/cn";
import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize    = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner and disables the button while true */
  loading?: boolean;
  /** Left icon slot — accepts any node */
  icon?: React.ReactNode;
}

const variants: Record<ButtonVariant, string> = {
  // The primary button carries a tinted shadow in the brand hue rather than a
  // neutral one, so it reads as raised off a page that is itself faintly violet.
  primary:   "bg-brand text-white shadow-sm shadow-brand/25 hover:bg-brand-dark hover:shadow-brand/35 active:scale-[.98] focus-visible:ring-brand/40",
  secondary: "bg-white border border-border text-ink hover:bg-brand-wash hover:border-brand/25 active:scale-[.98] focus-visible:ring-brand/30",
  danger:    "bg-hot   text-white shadow-sm shadow-hot/25 hover:bg-red-700 active:scale-[.98] focus-visible:ring-hot/40",
  ghost:     "bg-transparent text-muted hover:bg-brand-wash hover:text-ink active:scale-[.98] focus-visible:ring-brand/30",
};

// Min-height matches WCAG 2.5.5 (44 px) for md/lg
const sizes: Record<ButtonSize, string> = {
  sm: "px-3 py-1.5 text-sm min-h-[36px] rounded-md",
  md: "px-4 py-2.5 text-sm min-h-[44px] rounded-lg",
  lg: "px-5 py-3   text-base min-h-[52px] rounded-lg",
};

export function Button({
  variant = "primary",
  size    = "md",
  loading,
  icon,
  className,
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      disabled={disabled || loading}
      className={cn(
        "inline-flex items-center justify-center gap-2 font-semibold transition-all",
        "focus-visible:outline-none focus-visible:ring-2",
        "disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading ? (
        <span className="inline-block w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
      ) : (
        icon && <span className="flex-shrink-0">{icon}</span>
      )}
      {children}
    </button>
  );
}
