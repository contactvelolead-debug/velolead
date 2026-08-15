/**
 * Gupshup BSP WhatsApp provider.
 *
 * For orgs whose WhatsAppAccount.provider === "gupshup", sends go through Gupshup's
 * WhatsApp API instead of Meta's Graph API directly. Implements the SAME
 * WhatsAppProvider contract as metaCloud, so the call sites (template auto-reply,
 * free-form text, owner alert) are unchanged.
 *
 * Verified against Gupshup's current WhatsApp API docs (June 2026):
 *   • Session / text:  POST https://api.gupshup.io/wa/api/v1/msg
 *   • Template:        POST https://api.gupshup.io/wa/api/v1/template/msg
 *   • Auth header:     `apikey: <key>`           (NOT a Bearer token)
 *   • Body encoding:   application/x-www-form-urlencoded
 *   • Text payload:    message={"type":"text","text":"…"}, channel=whatsapp
 *   • Template payload: template={"id":"<uuid>","params":[…]}  (Gupshup identifies a
 *                       template by its UUID, and the UUID is language-specific)
 *   • Success body:    { "status": "submitted", "messageId": "<id>" }  (HTTP 2xx)
 *
 * Credential mapping (same encrypt-at-rest pattern as Meta):
 *   • creds.accessToken   = the decrypted Gupshup app API key  (the `apikey` header)
 *   • creds.providerConfig = non-secret Gupshup fields (see GupshupProviderConfig)
 */
import type { WhatsAppSendCreds } from "../waCreds";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import type {
  WhatsAppProvider,
  SendTemplateArgs,
  SendTextArgs,
  WhatsAppSendOutcome,
} from "./types";

const DEFAULT_API_BASE = "https://api.gupshup.io/wa/api/v1";

/**
 * Non-secret Gupshup config stored in WhatsAppAccount.providerConfig (Json).
 * The API key is NOT here — it lives encrypted in accessTokenEnc.
 */
export interface GupshupProviderConfig {
  /** Gupshup app name registered against the WhatsApp number (the `src.name` field). */
  appName:      string;
  /** Sender WhatsApp number, digits-only with country code (the `source` field). */
  sourceNumber: string;
  /** Optional base URL override (e.g. for a sandbox/region). Defaults to api.gupshup.io. */
  apiBaseUrl?:  string;
  /**
   * Maps an abstract template name (what the pipeline passes, e.g. "velolead_lead_reply")
   * to the Gupshup template UUID. When a name isn't found here, the name is used
   * AS the template id (lets an org store the UUID directly).
   */
  templateIds?: Record<string, string>;
}

/** Thrown on a Gupshup API failure. Same contract as MetaWhatsAppError: callers either
 *  swallow it (sendWAText) or let it propagate (cloudApiChannel / owner alert rethrow). */
export class GupshupError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Validate + extract the non-secret config and API key from the org's creds. */
function resolveGupshup(creds?: WhatsAppSendCreds | null): {
  apiKey:  string;
  config:  GupshupProviderConfig;
  baseUrl: string;
} {
  const apiKey = creds?.accessToken;
  if (!apiKey) throw new GupshupError(0, "Gupshup: missing API key (accessToken)");

  const raw = creds?.providerConfig;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new GupshupError(0, "Gupshup: missing providerConfig (appName + sourceNumber)");
  }
  const cfg = raw as Partial<GupshupProviderConfig>;
  if (typeof cfg.appName !== "string" || !cfg.appName.trim()) {
    throw new GupshupError(0, "Gupshup: providerConfig.appName is required");
  }
  if (typeof cfg.sourceNumber !== "string" || !cfg.sourceNumber.trim()) {
    throw new GupshupError(0, "Gupshup: providerConfig.sourceNumber is required");
  }

  const baseUrl = (typeof cfg.apiBaseUrl === "string" && cfg.apiBaseUrl.trim())
    ? cfg.apiBaseUrl.trim().replace(/\/+$/, "")
    : DEFAULT_API_BASE;

  return {
    apiKey,
    baseUrl,
    config: {
      appName:      cfg.appName.trim(),
      sourceNumber: cfg.sourceNumber.trim(),
      templateIds:  cfg.templateIds,
    },
  };
}

/** Gupshup's send-message JSON response (success and error share this shape). */
interface GupshupResponse {
  status?:    string; // "submitted" on success, "error" on failure
  messageId?: string;
  message?:   string; // human-readable error text when status === "error"
}

/** POST a form-encoded body to Gupshup and normalise the result to a WhatsAppSendOutcome. */
async function postForm(url: string, apiKey: string, params: URLSearchParams): Promise<WhatsAppSendOutcome> {
  const res = await fetchWithTimeout(url, {
    method:  "POST",
    headers: {
      apikey:         apiKey,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept:         "application/json",
    },
    body: params.toString(),
  });

  const data = (await res.json().catch(() => null)) as GupshupResponse | null;

  if (!res.ok || !data || data.status === "error") {
    const detail = data?.message ?? data?.status ?? `HTTP ${res.status}`;
    throw new GupshupError(res.status, `Gupshup API error: ${detail}`);
  }

  return { messageId: data.messageId };
}

/** Build a Gupshup provider bound to a set of send creds. */
export function createGupshupProvider(creds?: WhatsAppSendCreds | null): WhatsAppProvider {
  return {
    // `language` is intentionally unused: a Gupshup template UUID is itself
    // language-specific, so language selection happens via templateIds, not a field.
    async sendTemplate({ to, templateName, bodyParams }: SendTemplateArgs): Promise<WhatsAppSendOutcome> {
      const { apiKey, config, baseUrl } = resolveGupshup(creds);
      const templateId = config.templateIds?.[templateName] ?? templateName;

      const params = new URLSearchParams({
        source:      config.sourceNumber,
        destination: to,
        "src.name":  config.appName,
        template:    JSON.stringify({ id: templateId, params: bodyParams }),
      });

      return postForm(`${baseUrl}/template/msg`, apiKey, params);
    },

    async sendText({ to, text }: SendTextArgs): Promise<WhatsAppSendOutcome> {
      const { apiKey, config, baseUrl } = resolveGupshup(creds);

      const params = new URLSearchParams({
        channel:     "whatsapp",
        source:      config.sourceNumber,
        destination: to,
        "src.name":  config.appName,
        message:     JSON.stringify({ type: "text", text }),
      });

      return postForm(`${baseUrl}/msg`, apiKey, params);
    },
  };
}
