/**
 * RETIRED — the un-keyed Gupshup webhook.
 *
 * This path authenticated every tenant with ONE deployment-wide secret
 * (env.INBOUND_REPLY_SECRET) embedded in the callback URL. A shared secret
 * cannot separate tenants: anyone holding it could POST a message naming
 * ANOTHER customer's Gupshup app and have it delivered into that customer's
 * inbox. Every customer we onboard would have had to be handed the same secret
 * to paste into their own dashboard, which is exactly how such a secret leaks.
 *
 * Replaced by /api/webhooks/gupshup/{ingestKey}: per-org, unguessable, and safe
 * to show to one customer because knowing it grants nothing over any other. Both
 * onboarding paths now register that URL — the self-serve checklist shows it,
 * and the 1-click partner flow sets it on the app automatically.
 *
 * Kept as an explicit 410 rather than deleted so a stale callback URL fails
 * loudly in Gupshup's delivery logs instead of 404-ing into silence.
 */
import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    {
      error: "This endpoint has been retired.",
      hint:  "Use POST /api/webhooks/gupshup/{your ingest key} — copy it from Settings → Channels.",
    },
    { status: 410 },
  );
}
