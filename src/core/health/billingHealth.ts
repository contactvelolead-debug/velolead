/**
 * Billing configuration, as /api/health reports it — booleans only.
 *
 * An empty RAZORPAY_WEBHOOK_SECRET makes the Razorpay webhook route return 500 on
 * every delivery, so no payment ever activates through it, and the only trace was
 * a log line. This makes it visible from a browser. Pure and value-free by
 * construction: it takes the secret and returns only whether it is set, so the
 * value itself can never reach the response.
 */
export interface BillingHealth {
  webhookSecretConfigured: boolean;
}

export function billingHealth(webhookSecret: string | undefined): BillingHealth {
  return { webhookSecretConfigured: Boolean(webhookSecret && webhookSecret.trim()) };
}
