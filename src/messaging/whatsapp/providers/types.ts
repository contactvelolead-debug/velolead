/**
 * WhatsApp provider abstraction.
 *
 * Velolead can send WhatsApp messages via different transports — Meta Cloud API
 * (today) or a BSP such as Gupshup (added next). Every transport implements this
 * one interface, so the call sites (template auto-reply, free-form text, owner
 * alert) stay transport-agnostic: they build the message, then hand it to a
 * provider resolved from the org's creds (see getProvider in ./index).
 *
 * The args mirror exactly what the existing send sites already build for the Meta
 * Graph API, so swapping a provider in changes nothing about the message itself.
 */

/** A pre-approved template (HSM) send — the only kind allowed to OPEN a conversation. */
export interface SendTemplateArgs {
  /** Recipient phone, digits-only with country code, no "+". Caller normalises. */
  to:           string;
  /** Registered template name (e.g. "velolead_lead_reply"). */
  templateName: string;
  /** BCP-47 language code that matches the approved template. */
  language:     string;
  /** Ordered body parameters filling {{1}}, {{2}}, … in the template. */
  bodyParams:   string[];
}

/** A free-form text send — only valid inside the 24h customer-service window. */
export interface SendTextArgs {
  /** Recipient phone, digits-only with country code, no "+". */
  to:   string;
  /** The message text, sent verbatim. */
  text: string;
}

/** Result of a send — the provider's message id when the API returned one. */
export interface WhatsAppSendOutcome {
  messageId?: string;
}

/** Common contract every WhatsApp transport (Meta Cloud API, a BSP, …) implements. */
export interface WhatsAppProvider {
  sendTemplate(args: SendTemplateArgs): Promise<WhatsAppSendOutcome>;
  sendText(args: SendTextArgs): Promise<WhatsAppSendOutcome>;
}
