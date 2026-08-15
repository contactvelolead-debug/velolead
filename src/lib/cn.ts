import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Merge Tailwind classes without conflicts. Use everywhere instead of template literals. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
