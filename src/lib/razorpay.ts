import Razorpay from "razorpay";
import { env } from "./env";

/**
 * Razorpay client — constructed LAZILY, on first use.
 *
 * ⚠️ Why lazy matters: the SDK constructor throws when key_id is falsy
 *   (`throw new Error('`key_id` or `oauthToken` is mandatory')`).
 * Building the client at module scope therefore made a blank RAZORPAY_KEY_ID an
 * IMPORT-TIME crash — which took down /billing, /api/billing/checkout and the
 * cancel action with a 500, and could fail `next build` during page-data
 * collection. Worse, the dashboard redirects any org without access to /billing,
 * so an expired trial landed on a hard-500 with no way to pay.
 *
 * Now a missing key degrades instead: isRazorpayConfigured() is false, callers
 * show "billing unavailable", and the rest of the app boots and runs normally.
 */
declare global {
  // eslint-disable-next-line no-var
  var __razorpay: Razorpay | undefined;
}

/** Thrown by getRazorpay() when billing credentials are not configured. */
export class RazorpayNotConfiguredError extends Error {
  constructor() {
    super("Razorpay is not configured (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are unset)");
    this.name = "RazorpayNotConfiguredError";
  }
}

/** True when checkout/cancel/invoice calls can actually succeed. */
export function isRazorpayConfigured(): boolean {
  return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}

/**
 * The shared Razorpay client. One instance per process (cached on globalThis so
 * Next.js hot-reloads don't leak clients). Throws RazorpayNotConfiguredError when
 * credentials are missing — call isRazorpayConfigured() first on any path that
 * should degrade rather than error.
 */
export function getRazorpay(): Razorpay {
  if (!isRazorpayConfigured()) throw new RazorpayNotConfiguredError();
  return (globalThis.__razorpay ??= new Razorpay({
    key_id:     env.RAZORPAY_KEY_ID,
    key_secret: env.RAZORPAY_KEY_SECRET,
  }));
}
