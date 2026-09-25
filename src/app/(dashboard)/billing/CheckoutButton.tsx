"use client";
import { BRAND } from "@/lib/brandColors";

import { useState } from "react";
import { Button } from "@/components/ui";

interface Props {
  planKey: string;
  label: string;
  current?: boolean;
  /** When true (and not current), render as a "Switch to this plan" action */
  changePlan?: boolean;
}

// Razorpay checkout.js global (loaded on demand).
declare global {
  interface Window {
    Razorpay: new (options: Record<string, unknown>) => { open(): void };
  }
}

export function CheckoutButton({ planKey, label, current, changePlan }: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/checkout", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ planKey }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data as { error?: string }).error ?? "Checkout failed");
      }
      const { subscriptionId, keyId } = await res.json() as { subscriptionId: string; keyId: string };

      await loadRazorpayScript();

      const rzp = new window.Razorpay({
        key:             keyId,
        subscription_id: subscriptionId,
        name:            "Velolead",
        description:     label,
        handler: () => { window.location.href = "/billing?subscribed=1"; },
        modal: { ondismiss: () => setLoading(false) },
        prefill: {},
        theme: { color: BRAND }, // Razorpay takes a string, not a class
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setLoading(false);
    }
  }

  if (current) {
    return (
      <div className="w-full text-center py-2 rounded-lg bg-green-50 border border-green-200 text-sm font-bold text-green-700">
        ✓ Current plan
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <Button
        variant={changePlan ? "secondary" : "primary"}
        size="md"
        className="w-full"
        onClick={handleClick}
        loading={loading}
      >
        {changePlan ? "Switch to this plan" : "Subscribe"}
      </Button>
      {error && <p className="text-xs text-hot">{error}</p>}
    </div>
  );
}

function loadRazorpayScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window.Razorpay !== "undefined") return resolve();
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Razorpay script"));
    document.head.appendChild(script);
  });
}
