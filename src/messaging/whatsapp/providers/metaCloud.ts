/**
 * Meta WhatsApp Cloud API provider.
 *
 * This is the byte-for-byte home of the graph.facebook.com send logic that used
 * to live inline in cloudApiChannel.ts, sendWaText.ts, and sendWhatsAppOwnerAlert.
 * It resolves the org's transport (number/token/language) via resolveWaTransport —
 * the org's own creds win, env is the dev/test fallback — and POSTs the same
 * payloads with the same `Authorization: Bearer <token>` header.
 *
 * On a non-OK response (or an `error` body) it throws MetaWhatsAppError carrying
 * the HTTP status + parsed Meta error, so each call site can format its OWN
 * existing error string unchanged.
 */
import { resolveWaTransport, type WhatsAppSendCreds } from "../waCreds";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import type {
  WhatsAppProvider,
  SendTemplateArgs,
  SendTextArgs,
  WhatsAppSendOutcome,
} from "./types";
import { GRAPH_VERSION } from "@/lib/metaGraphVersion";

/** Parsed Meta Graph API error body. */
export interface MetaApiError {
  message?: string;
  code?:    number;
  type?:    string;
}

/**
 * Thrown when the Graph API returns a non-OK response or an `error` body. Carries
 * the HTTP status and the parsed Meta error so callers can reproduce their exact
 * site-specific error messages. Name is intentionally left as the inherited
 * "Error" so String(err) logging stays identical to the old inline throws.
 */
export class MetaWhatsAppError extends Error {
  readonly status:   number;
  readonly apiError?: MetaApiError;
  constructor(status: number, apiError?: MetaApiError) {
    super(apiError?.message ?? String(status));
    this.status   = status;
    this.apiError = apiError;
  }
}

/**
 * Build a Meta Cloud API provider bound to a set of send creds. resolveWaTransport
 * is evaluated per send (mirroring the old inline behaviour) so creds/env changes
 * take effect immediately.
 */
export function createMetaCloudProvider(creds?: WhatsAppSendCreds | null): WhatsAppProvider {
  function endpoint(): { url: string; accessToken: string } {
    const transport = resolveWaTransport(creds);
    // Call sites guard for missing creds with their own behaviour BEFORE reaching
    // here; this is a defensive fallback that should never fire in those paths.
    if (!transport) throw new Error("metaCloud: no WhatsApp creds (per-org or env) configured");
    return {
      url:         `https://graph.facebook.com/${GRAPH_VERSION}/${transport.phoneNumberId}/messages`,
      accessToken: transport.accessToken,
    };
  }

  return {
    async sendTemplate({ to, templateName, language, bodyParams }: SendTemplateArgs): Promise<WhatsAppSendOutcome> {
      const { url, accessToken } = endpoint();

      const payload = {
        messaging_product: "whatsapp",
        to,
        type:              "template",
        template: {
          name:     templateName,
          language: { code: language },
          components: [
            {
              type:       "body",
              parameters: bodyParams.map((text) => ({ type: "text", text })),
            },
          ],
        },
      };

      const res = await fetchWithTimeout(url, {
        method:  "POST",
        headers: {
          Authorization:  `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json() as {
        messages?: { id: string }[];
        error?:    MetaApiError;
      };

      if (!res.ok || data.error) throw new MetaWhatsAppError(res.status, data.error);

      return { messageId: data.messages?.[0]?.id };
    },

    async sendText({ to, text }: SendTextArgs): Promise<WhatsAppSendOutcome> {
      const { url, accessToken } = endpoint();

      const res = await fetchWithTimeout(url, {
        method:  "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          type: "text",
          text: { body: text },
        }),
      });

      const data = await res.json() as { messages?: [{ id: string }]; error?: MetaApiError };
      if (!res.ok || data.error) throw new MetaWhatsAppError(res.status, data.error);
      return { messageId: data.messages?.[0]?.id };
    },
  };
}
