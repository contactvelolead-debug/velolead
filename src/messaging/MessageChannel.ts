/** Every channel (SMS, email, WhatsApp) implements this interface. */
import type { WhatsAppSendCreds } from "./whatsapp/waCreds";

export interface SendOptions {
  to: { name?: string | null; email?: string | null; phone?: string | null };
  body:     string;    // the AI-generated message text; channels use it as-is or as a template param
  subject?: string;    // email only
  leadId:   string;    // for reply tracking headers / metadata
  // WhatsApp only: override the HSM template name (e.g. a follow-up template).
  // Ignored by SMS/email. Falls back to the lead-reply template when unset.
  templateName?: string;
  // WhatsApp only: the SENDING ORG'S own creds (number/token/templates). When
  // present they are used; otherwise the channel falls back to global env (dev).
  // Ignored by SMS/email today, but shaped so a per-org sender can slot in later.
  waCreds?: WhatsAppSendCreds | null;
}

export interface SendResult {
  channelMessageId?: string; // provider message ID (Resend, MSG91, wamid…)
  // SMS and WhatsApp are constrained to pre-approved templates, so the text
  // actually delivered to the lead may differ from SendOptions.body.
  // Store this in Message.body when present.
  actualBody?: string;
}

export interface MessageChannel {
  name: string; // "email" | "sms" | "whatsapp"
  send(opts: SendOptions): Promise<SendResult>;
}
