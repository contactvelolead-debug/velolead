/**
 * The brand palette as plain hex, for the places Tailwind cannot reach.
 *
 * tailwind.config.ts owns these colours for everything rendered with classes.
 * But several surfaces take a colour as a STRING — Clerk's appearance object on
 * the sign-in and sign-up pages, Razorpay's checkout theme, the OpenGraph image
 * (rendered by satori, no stylesheet), and global-error.tsx (which renders when
 * the root layout itself has failed, so no CSS is loaded).
 *
 * Every one of those had the old teal hardcoded and was missed when the theme
 * changed, which is how an app ends up with a violet dashboard behind a teal
 * sign-in page — on the first screen an agency ever sees. Importing from here
 * means the next change is one file, and `grep BRAND` finds every consumer.
 */

export const BRAND         = "#6D28D9"; // violet-700 — primary
export const BRAND_LIGHT   = "#8B5CF6"; // violet-500 — gradients, focus rings
export const BRAND_DARK    = "#5B21B6"; // violet-800 — hover/pressed
export const BRAND_WASH    = "#F5F3FF"; // violet-50  — tinted surfaces
export const INK           = "#18161F"; // primary text
export const CANVAS        = "#F6F5FA"; // page background
export const BORDER        = "#E7E4F0"; // default border
