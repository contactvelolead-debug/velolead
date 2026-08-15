import { cn } from "@/lib/cn";
import type { InputHTMLAttributes, TextareaHTMLAttributes, SelectHTMLAttributes } from "react";

// ── Input ──────────────────────────────────────────────────────────────────────

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

export function Input({ className, error, ...props }: InputProps) {
  return (
    <input
      className={cn(
        "w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border text-sm bg-white text-ink",
        "placeholder-gray-400 transition-colors",
        "focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand",
        "disabled:bg-gray-50 disabled:text-gray-400 disabled:cursor-not-allowed",
        error ? "border-red-400 focus:ring-red-300/30" : "border-border",
        className,
      )}
      {...props}
    />
  );
}

// ── Textarea ───────────────────────────────────────────────────────────────────

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

export function Textarea({ className, error, ...props }: TextareaProps) {
  return (
    <textarea
      className={cn(
        "w-full px-3.5 py-2.5 rounded-lg border text-sm bg-white text-ink",
        "placeholder-gray-400 transition-colors resize-y leading-relaxed",
        "focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand",
        "disabled:bg-gray-50 disabled:text-gray-400 disabled:cursor-not-allowed",
        error ? "border-red-400 focus:ring-red-300/30" : "border-border",
        className,
      )}
      {...props}
    />
  );
}

// ── Select ─────────────────────────────────────────────────────────────────────

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  error?: boolean;
}

export function Select({ className, error, ...props }: SelectProps) {
  return (
    <select
      className={cn(
        "w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border text-sm bg-white text-ink",
        "transition-colors appearance-none",
        "focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand",
        "disabled:bg-gray-50 disabled:text-gray-400 disabled:cursor-not-allowed",
        error ? "border-red-400 focus:ring-red-300/30" : "border-border",
        className,
      )}
      {...props}
    />
  );
}
