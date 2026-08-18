/**
 * Meta WhatsApp Cloud API channel.
 *
 * Uses the same Meta App (and Business Manager) already set up for Lead Ads.
 * First outbound messages MUST be pre-approved template messages (HSM).
 * Once the lead replies, you can send free-form messages within a 24-hour window.
 *
 * Template to register in Meta Business Manager:
 *   Name:     velolead_lead_reply   (or set WHATSAPP_LEAD_TEMPLATE_NAME)
 *   Category: UTILITY
 *   Language: English / Hindi as needed
 *   Body:     see DEFAULT_TEMPLATES.leadReply in @/messaging/whatsapp/defaultTemplates
 *   Parameters: {{1}} = lead name
 *
 * ⚠️ Register a body that ENDS WITH A QUESTION. Nothing downstream of first contact
 * runs until the lead replies — qualification, scoring and the owner's hot-lead alert
 * are all reply-driven. A "we'll contact you shortly" template silently kills the
 * funnel. The shared default copy is written to invite an answer; mirror it.
 *
 * Env vars:
 *   WHATSAPP_PHONE_NUMBER_ID   — from Meta → WhatsApp → API Setup → Phone Number ID
 *   WHATSAPP_ACCESS_TOKEN      — permanent system-user token (see onboarding notes)
 *   WHATSAPP_LEAD_TEMPLATE_NAME  — default "velolead_lead_reply"
 *   WHATSAPP_TEMPLATE_LANGUAGE   — default "en"
 */
import { env } from "@/lib/env";
import type { MessageChannel, SendOptions, SendResult } from "../MessageChannel";
import { resolveWaTransport, pickTemplate } from "./waCreds";
import { getDefaultTemplate, renderTemplate } from "./defaultTemplates";
import { templateGreetingName } from "@/core/leads/leadName";
import { getProvider, MetaWhatsAppError } from "./providers";

// Phone normalisation — WhatsApp expects digits only, WITH country code, no +
function normaliseForWA(phone: string): string {
  return phone.replace(/^\+/, "").replace(/[\s\-\(\)]/g, "");
}

export const whatsappChannel: MessageChannel = {
  name: "whatsapp",

  async send({ to, leadId, templateName: templateOverride, body, waCreds }: SendOptions): Promise<SendResult> {
    if (!to.phone) throw new Error("whatsappChannel: lead has no phone number");

    // Prefer the sending org's OWN number/token; env is dev/test fallback only.
    const transport = resolveWaTransport(waCreds);
    if (!transport) throw new Error("whatsappChannel: no WhatsApp creds (per-org or env) configured");

    // A follow-up step can request a dedicated template; otherwise use the org's
    // own lead-reply template, then env, then the built-in default. (WhatsApp
    // requires an approved template for any business-initiated message with no
    // open 24h session.)
    const templateName     = templateOverride
      || pickTemplate(waCreds, "leadReply")
      || env.WHATSAPP_LEAD_TEMPLATE_NAME
      || "velolead_lead_reply";
    const usingOverride    = Boolean(templateOverride);
    const templateLanguage = transport.templateLanguage;
    // Junk profile names ("....", "N/A") would render "Namaste ....!" as the
    // very first thing a customer sees. Fall back to a neutral honorific.
    const leadName         = templateGreetingName(to.name);
    const phone            = normaliseForWA(to.phone);

    // Send via the org's resolved provider (Meta Cloud API today). The transport
    // (number/token/URL) lives inside the provider; we pass the built template.
    let messageId: string | undefined;
    try {
      ({ messageId } = await getProvider(waCreds).sendTemplate({
        to:           phone,
        templateName,
        language:     templateLanguage,
        bodyParams:   [leadName], // fills {{1}} in the template
      }));
    } catch (err) {
      if (err instanceof MetaWhatsAppError) {
        const e = err.apiError;
        throw new Error(
          `WhatsApp Cloud API error ${e?.code ?? err.status}: ${e?.message ?? "unknown"} (leadId=${leadId})`
        );
      }
      throw err;
    }

    // Representative stored text. Meta returns only a message id, never the rendered
    // body, so we reconstruct it from the SAME canonical copy the Gupshup onboarding
    // flow submits for approval (@/messaging/whatsapp/defaultTemplates) — one source
    // of truth, so the dashboard transcript matches what the lead actually received.
    // For a follow-up template override we can't know the registered text, so store
    // the intended reminder body as the closest representation.
    const actualBody = usingOverride
      ? body
      : renderTemplate(getDefaultTemplate("leadReply").content, [leadName]);

    return { channelMessageId: messageId, actualBody };
  },
};
