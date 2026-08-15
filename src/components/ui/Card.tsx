import { cn } from "@/lib/cn";
import type { HTMLAttributes } from "react";

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Controls internal padding */
  padding?: "none" | "sm" | "md" | "lg";
}

const paddings = {
  none: "",
  sm:   "p-3",
  md:   "p-4",
  lg:   "p-6",
} satisfies Record<NonNullable<CardProps["padding"]>, string>;

/** White surface with border, soft shadow, rounded corners. */
export function Card({ className, padding = "md", ...props }: CardProps) {
  return (
    <div
      className={cn(
        "bg-white border border-border rounded-xl shadow-card",
        paddings[padding],
        className,
      )}
      {...props}
    />
  );
}
