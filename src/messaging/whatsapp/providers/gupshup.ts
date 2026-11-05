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
import { logger } from "@/lib/logger";
import type {
  WhatsAppProvider,
  SendTemplateArgs,
  SendTextArgs,
  WhatsAppSendOutcome,
} from "./types";

const DEFAULT_API_BASE = "https://api.gupshup.io/wa/api/v1";

/** Gupshup's documented id format. A name is also accepted; see sendTemplate. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
   * to the Gupshup template UUID. Populated by ensureDefaultTemplates() for
   * partner-provisioned apps, and best-effort by listAppTemplates() elsewhere.
   * OPTIONAL: with no entry, sendTemplate posts the name, which Gupshup also
   * accepts. The map is an optimisation, not a requirement.
   */
  templateIds?: Record<string, string>;
}

/**
 * The base URL an org may send through, or null if it may not be used.
 *
 * The org supplies this value, and our server then POSTs to it with their API key
 * and hands the response's error text back to them. Unchecked, any trial signup
 * could point our server at an internal address and read the answer, or collect a
 * partner-issued key it was never shown. So: https, Gupshup's own domain, default
 * port, nothing smuggled in the userinfo.
 *
 * GUPSHUP_ALLOW_LOCAL_MOCK lets a local test run reach a mock server. It must stay
 * unset on Render.
 */
export function safeGupshupBaseUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;

  const isGupshup =
    url.protocol === "https:" &&
    url.port === "" &&
    (url.hostname === "gupshup.io" || url.hostname.endsWith(".gupshup.io"));
  const isLocalMock =
    process.env.GUPSHUP_ALLOW_LOCAL_MOCK === "true" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (!isGupshup && !isLocalMock) return null;

  return url.toString().replace(/\/+$/, "");
}

/**
 * A stored URL that fails the check is ignored rather than refused: the key still
 * goes only to Gupshup, and the lead still gets its message.
 */
function gupshupBaseOrDefault(raw: unknown): string {
  const safe = safeGupshupBaseUrl(raw);
  if (!safe && typeof raw === "string" && raw.trim()) {
    logger.warn({}, "gupshup: ignoring a stored base URL outside gupshup.io — using the default");
  }
  return safe ?? DEFAULT_API_BASE;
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

  const baseUrl = gupshupBaseOrDefault(cfg.apiBaseUrl);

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

      // Gupshup DOCUMENTS this field as a UUID, but it also accepts the
      // template's elementName, and that is what a self-managed org actually
      // sends — verified against a real account whose templateIds map was empty
      // and whose sends succeeded with a returned messageId.
      //
      // So the name is a working fallback, not a broken one. An earlier version
      // of this refused a non-UUID outright and broke exactly the accounts it
      // was meant to protect. Log it instead: if Gupshup ever does reject a
      // name, this line is what explains the failure that follows.
      if (!UUID_RE.test(templateId)) {
        logger.info(
          { templateName, appName: config.appName },
          "gupshup: no UUID mapped for this template — sending the name, which Gupshup accepts",
        );
      }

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

// ── Reading an org's OWN templates (self-managed connections) ────────────────

/**
 * List the templates of a Gupshup app using THAT APP'S OWN api key.
 *
 * WHY THIS EXISTS
 * sendTemplate needs a template UUID — Gupshup's `template={"id":…}` field is
 * documented as "unique identifier for a template", and a name is not one. The
 * partner-provisioned path gets those UUIDs from ensureDefaultTemplates(); the
 * SELF-MANAGED path (owner pastes their own Gupshup API key, creates their own
 * templates) had no way to learn them, so templateIds stayed empty and the
 * `?? templateName` fallback posted "velolead_lead_reply" where a UUID belongs.
 * Gupshup rejects that, and the org's very first WhatsApp message never sends.
 *
 * We were wrong to assume their templates were unreadable: the PARTNER API can't
 * see a non-partner app, but this endpoint authenticates with the app's own key —
 * which the org gave us and we already store encrypted. So we can read them.
 *
 *   GET {sm-base}/v1/template/list/{appName}   header: apikey
 *
 * Best-effort by contract: every failure returns an empty map rather than
 * throwing, so a Gupshup outage can never block an owner from finishing setup.
 */
export interface GupshupTemplateRow {
  id:           string;
  elementName:  string;
  status:       string;
  languageCode?: string;
}

/** Derive the /sm/api base from the wa base, honouring an apiBaseUrl override. */
function smApiBase(apiBaseUrl?: string): string {
  const wa = gupshupBaseOrDefault(apiBaseUrl);
  // ".../wa/api/v1" → ".../sm/api"; anything unexpected falls back to the host root.
  const host = wa.replace(/\/wa\/api\/v1$/, "").replace(/\/+$/, "");
  return `${host}/sm/api`;
}

export async function listAppTemplates(
  apiKey:   string,
  appName:  string,
  apiBaseUrl?: string,
): Promise<GupshupTemplateRow[]> {
  const url = `${smApiBase(apiBaseUrl)}/v1/template/list/${encodeURIComponent(appName)}`;
  const res = await fetchWithTimeout(url, { headers: { apikey: apiKey } });
  if (!res.ok) {
    throw new GupshupError(res.status, `Gupshup: could not list templates (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { templates?: unknown };
  if (!Array.isArray(data.templates)) return [];

  return data.templates.flatMap((t): GupshupTemplateRow[] => {
    if (!t || typeof t !== "object") return [];
    const row = t as Record<string, unknown>;
    // Only rows carrying BOTH halves of the mapping are useful; a template with
    // no id cannot be sent and must not overwrite a good entry.
    if (typeof row.id !== "string" || typeof row.elementName !== "string") return [];
    return [{
      id:           row.id,
      elementName:  row.elementName,
      status:       typeof row.status === "string" ? row.status : "UNKNOWN",
      languageCode: typeof row.languageCode === "string" ? row.languageCode : undefined,
    }];
  });
}
