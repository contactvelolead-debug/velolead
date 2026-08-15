/**
 * Presentational helpers for "where did this lead come from".
 *
 * Leads forwarded through the Email-to-Lead bridge from Facebook are tagged at
 * ingestion with rawPayload.channel === "facebook" (see the lead-email webhook).
 * This lets the UI show a "Facebook (via email)" badge instead of the generic
 * Email-to-Lead source label — no schema/source-type change needed.
 */

/**
 * True when this lead arrived via the Email-to-Lead bridge from Facebook.
 * rawPayload is freeform JSON (possibly null / not an object on legacy leads),
 * so guard the type before reading .channel — never throw.
 */
export function isFacebookViaEmail(rawPayload: unknown): boolean {
  if (typeof rawPayload !== "object" || rawPayload === null) return false;
  return (rawPayload as Record<string, unknown>).channel === "facebook";
}

/**
 * True when the LEAD started the conversation on WhatsApp — a Click-to-WhatsApp ad,
 * a wa.me link, a QR code, or simply messaging the business. Tagged at ingestion
 * with rawPayload.channel === "whatsapp" (see sources/whatsapp/whatsappInboundSource).
 *
 * These leads have no LeadSource row (sourceId is null, no enum value needed), so
 * this is what lets the dashboard label them instead of showing no origin at all.
 */
export function isWhatsAppInbound(rawPayload: unknown): boolean {
  if (typeof rawPayload !== "object" || rawPayload === null) return false;
  return (rawPayload as Record<string, unknown>).channel === "whatsapp";
}

/**
 * Click-to-WhatsApp ad headline for an inbound lead, when the provider sent one.
 * Returns null whenever attribution is absent or malformed — never throws.
 */
export function whatsAppAdHeadline(rawPayload: unknown): string | null {
  if (typeof rawPayload !== "object" || rawPayload === null) return null;
  const referral = (rawPayload as Record<string, unknown>).referral;
  if (typeof referral !== "object" || referral === null) return null;
  const headline = (referral as Record<string, unknown>).headline;
  return typeof headline === "string" && headline.trim() ? headline.trim() : null;
}
