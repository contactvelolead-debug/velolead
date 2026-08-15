"use server";
/**
 * Cancel the active subscription via the EXISTING Razorpay client.
 * The DB row is NOT mutated here — the subscription.cancelled webhook
 * (handleSubscriptionEvent) is the authoritative source, exactly like checkout.
 */
import { revalidatePath } from "next/cache";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { getRazorpay, isRazorpayConfigured } from "@/lib/razorpay";
import { resolveBillingState } from "@/core/billing/billingScope";

export async function cancelSubscription(): Promise<{ ok?: boolean; error?: string }> {
  const { orgId } = await requireOrg();

  // Only the paying org may cancel. A managed client cancelling here would kill
  // the agency's subscription for every other client on it too.
  const billing = await resolveBillingState(orgId);
  if (billing.inherited) {
    return { error: "This business is billed by your agency — only they can change the plan." };
  }

  const sub = await db.subscription.findUnique({
    where:  { orgId },
    select: { razorpaySubId: true, status: true },
  });
  if (!sub?.razorpaySubId) return { error: "No active subscription found." };
  if (sub.status !== "ACTIVE") return { error: "Only active subscriptions can be cancelled." };
  if (!isRazorpayConfigured()) return { error: "Billing is not configured — contact support." };

  try {
    // cancel_at_cycle_end = true → keeps access until the period ends.
    // Razorpay then emits subscription.cancelled, which our webhook persists.
    await getRazorpay().subscriptions.cancel(sub.razorpaySubId, true);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Cancellation failed — please try again." };
  }

  revalidatePath("/billing");
  return { ok: true };
}
