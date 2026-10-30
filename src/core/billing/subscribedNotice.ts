/**
 * What /billing?subscribed=1 tells a customer who has just paid.
 *
 * Pure, so the wording is tested rather than eyeballed. The page used to say
 * "Payment received! Your subscription activates within a few seconds" no matter
 * what — even when no webhook would ever arrive and the plan never activated.
 * Now it says what syncSubscriptionFromRazorpay actually found.
 */
import type { SyncResult } from "@/core/billing/syncSubscriptionFromRazorpay";

export interface SubscribedNotice {
  tone:        "success" | "pending" | "problem";
  text:        string;
  /** Offer a refresh — re-running the pull — when it may still resolve. */
  showRefresh: boolean;
}

/** Razorpay statuses meaning the charge failed or the subscription ended. */
const FAILED = new Set(["halted", "cancelled", "completed", "expired"]);

export function subscribedNotice(result: SyncResult | null, isActiveNow: boolean): SubscribedNotice {
  if (isActiveNow && result?.kind !== "pending_grace") {
    return { tone: "success", text: "✓ Payment received — your plan is active.", showRefresh: false };
  }

  if (result?.kind === "pending_grace") {
    return {
      tone: "pending",
      text: "✓ Payment received — switching you to your new plan. Your current plan keeps working meanwhile; this usually takes a minute.",
      showRefresh: true,
    };
  }

  if (result?.kind === "not_paid") {
    const status = result.razorpayStatus.toLowerCase();
    if (status === "not_found") {
      return {
        tone: "problem",
        text: "We couldn't find this payment at Razorpay. If money left your account, email support@velolead.in and we'll sort it out today.",
        showRefresh: true,
      };
    }
    if (FAILED.has(status)) {
      return {
        tone: "problem",
        text: `Razorpay says this payment did not go through (status: ${status}). You can try again below.`,
        showRefresh: false,
      };
    }
    // created / authenticated / pending: started, but no charge confirmed yet.
    return {
      tone: "pending",
      text: `Razorpay hasn't confirmed this payment yet (status: ${status}). If money has left your account, refresh in a minute.`,
      showRefresh: true,
    };
  }

  if (result?.kind === "org_mismatch") {
    return {
      tone: "problem",
      text: "Something didn't match up with this payment. Email support@velolead.in and we'll activate it by hand.",
      showRefresh: false,
    };
  }

  // Not configured, no row yet (a race with our own checkout write), already
  // applied but not yet visible, or Razorpay unreachable — all resolve on retry.
  return { tone: "pending", text: "Payment received — activating your plan.", showRefresh: true };
}
