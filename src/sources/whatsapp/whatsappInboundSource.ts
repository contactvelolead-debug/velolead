/**
 * Inbound-WhatsApp lead source — the Click-to-WhatsApp (CTWA) / walk-in channel.
 *
 * Every other source is a FORM the lead filled somewhere else. This one is the
 * lead messaging the business directly on WhatsApp: from a Click-to-WhatsApp ad,
 * a wa.me link, a QR code, a referral, or simply saving the number.
 *
 * Why it matters: CTWA is the fastest-growing Meta ad format and the highest-intent
 * inbound channel for Indian SMEs — and until now handleInboundMessage DROPPED any
 * message from a number it didn't already have a lead for. Those were the best
 * leads in the funnel, silently discarded.
 *
 * Deliberately does NOT introduce a LeadSourceType enum value: that would require a
 * migration against the baselined production DB. Lead.sourceId stays null and the
 * origin is recorded in rawPayload.channel === "whatsapp", mirroring how
 * "facebook via email" is tagged (see core/leads/leadSource.ts).
 */
import type { NormalizedLead } from "@/sources/LeadSource";
import { normalizePhone } from "@/core/leads/normalizePhone";

/**
 * Click-to-WhatsApp ad attribution, when the provider sends it.
 *
 * Meta attaches a `referral` object to the FIRST message of a CTWA conversation.
 * Field names below follow Meta's Cloud API. Everything is optional and parsed
 * defensively — providers differ and Gupshup's exact shape is unverified, so a
 * missing or unexpected payload must never break lead capture.
 */
export interface WhatsAppReferral {
  sourceType?: string | null; // "ad" | "post" | …
  sourceId?:   string | null; // the ad / post id
  sourceUrl?:  string | null;
  headline?:   string | null;
  body?:       string | null;
  ctwaClid?:   string | null; // click id, for matching back to Meta reporting
}

/** Pull a referral out of a raw provider payload without trusting its shape. */
export function parseWhatsAppReferral(raw: unknown): WhatsAppReferral | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): string | null =>
    typeof v === "string" && v.trim() ? v.trim() : null;

  const out: WhatsAppReferral = {
    sourceType: str(r.source_type ?? r.sourceType),
    sourceId:   str(r.source_id   ?? r.sourceId),
    sourceUrl:  str(r.source_url  ?? r.sourceUrl),
    headline:   str(r.headline),
    body:       str(r.body),
    ctwaClid:   str(r.ctwa_clid   ?? r.ctwaClid),
  };

  // All-empty means the provider sent an object we don't understand — treat as absent.
  return Object.values(out).some(Boolean) ? out : null;
}

export interface WhatsAppInboundLeadInput {
  orgId:              string;
  /** Sender's WhatsApp number in the provider's raw format. */
  fromPhone:          string;
  /** The first message they sent — becomes the enquiry text. */
  text:               string;
  /** WhatsApp profile name, when the provider supplies it. */
  senderName?:        string | null;
  /** Provider message id — used as the dedup key. */
  providerMessageId?: string | null;
  /** CTWA attribution, when present. */
  referral?:          WhatsAppReferral | null;
  /** Screener judged this sender not to be a customer — keep the lead, send nothing. */
  screenedOut?:       boolean;
}

/**
 * Map a first-contact WhatsApp message to the standard NormalizedLead shape.
 *
 * providerLeadId is the provider's message id, prefixed to keep it distinct from
 * other sources' id spaces. That makes a duplicate webhook delivery a no-op via the
 * UNIQUE(orgId, providerLeadId) guard in ingestLead. When the provider sends no id
 * we fall back to null and rely on ingestLead's 24h cross-source phone dedup.
 */
export function normalizeWhatsAppInboundLead(input: WhatsAppInboundLeadInput): NormalizedLead {
  const name = input.senderName?.trim() || null;

  return {
    orgId:          input.orgId,
    sourceId:       null, // no LeadSourceType for WhatsApp — origin lives in rawPayload
    providerLeadId: input.providerMessageId ? `wa:${input.providerMessageId}` : null,
    name,
    email:          null, // WhatsApp never gives us an email
    phone:          normalizePhone(input.fromPhone),
    // They messaged us — the 24h session is open, so no first-contact template.
    originatedInbound: true,
    ...(input.screenedOut ? { screenedOut: true } : {}),
    rawPayload: {
      channel: "whatsapp",
      inbound: true,
      // `message` is the key extractEnquiry() reads, so the owner's alert and the
      // dashboard both show what the lead actually asked for.
      message: input.text,
      senderName: name,
      ...(input.referral ? { referral: input.referral } : {}),
    },
  };
}
