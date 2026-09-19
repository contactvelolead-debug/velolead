/**
 * Gupshup PARTNER (ISV / Tech Provider) onboarding client — powers "1-click connect".
 *
 * SERVER-ONLY. Uses Velolead's own partner login (env.GUPSHUP_PARTNER_*) to drive the
 * embedded-signup flow on behalf of a customer org. Nothing here is ever sent to the
 * browser; the per-app API key it fetches is encrypted before storage by the caller.
 *
 * Verified against Gupshup's current Partner docs (June 2026):
 *   • Login:        POST {base}/account/login            (email,password) → { token }
 *   • Create app:   POST {base}/app                       header token; (name) → { appId }
 *   • Set callback: PUT  {base}/app/{appId}/callbackUrl   header token; (callbackUrl)
 *   • Embed link:   GET  {base}/app/{appId}/onboarding/embed/link  header token → { link }
 *   • App API key:  GET  {base}/app/{appId}/token         header token → { token: { token }}
 *   • App list:     GET  {base}/account/api/partnerApps   header token → { partnerAppsList }
 *
 * NOTE: exact JSON field names sit behind Gupshup's partner login, so every response
 * is parsed DEFENSIVELY (multiple candidate keys). Confirm field names against your
 * live partner account on first integration; the endpoints/method/headers are stable.
 */
import { env } from "@/lib/env";
import { gupshupCallbackToken } from "@/lib/gupshupCallbackAuth";
import { logger } from "@/lib/logger";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import {
  DEFAULT_TEMPLATES,
  CORE_TEMPLATE_KEYS,
  BOOKING_TEMPLATE_KEYS,
  buildTemplateExample,
  type TemplateKey,
  type DefaultTemplate,
} from "@/messaging/whatsapp/defaultTemplates";

/** True when Velolead's partner credentials are configured (else 1-click is hidden). */
export function isGupshupOnboardingConfigured(): boolean {
  return Boolean(env.GUPSHUP_PARTNER_EMAIL && env.GUPSHUP_PARTNER_PASSWORD);
}

export class GupshupOnboardingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GupshupOnboardingError";
  }
}

const base = () => env.GUPSHUP_PARTNER_API_BASE.replace(/\/+$/, "");

/** Read the first present, non-empty string among candidate keys (defensive parsing). */
function pickStr(obj: unknown, ...keys: string[]): string | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const rec = obj as Record<string, unknown>;
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

/** Gupshup app names must be unique + alphanumeric. Derive a stable one per org. */
export function sanitizeGupshupAppName(orgId: string): string {
  const slug = orgId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 24);
  return `velolead${slug}`;
}

// ── Partner token (cached for the process; Gupshup expires it ~24h) ─────────────
let cachedToken: { token: string; fetchedAt: number } | null = null;
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // refresh well within Gupshup's 24h expiry

async function partnerToken(): Promise<string> {
  if (cachedToken && Date.now() - cachedToken.fetchedAt < TOKEN_TTL_MS) return cachedToken.token;
  if (!isGupshupOnboardingConfigured()) {
    throw new GupshupOnboardingError("Gupshup partner credentials are not configured");
  }

  const res = await fetchWithTimeout(`${base()}/account/login`, {
    method:  "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      email:    env.GUPSHUP_PARTNER_EMAIL,
      password: env.GUPSHUP_PARTNER_PASSWORD,
    }).toString(),
  });
  const data = (await res.json().catch(() => null)) as unknown;
  const token = pickStr(data, "token", "partnerToken");
  if (!res.ok || !token) {
    throw new GupshupOnboardingError(`partner login failed (HTTP ${res.status})`);
  }
  cachedToken = { token, fetchedAt: Date.now() };
  return token;
}

/** Authenticated partner request returning parsed JSON (throws on non-2xx). */
async function partnerFetch(
  path: string,
  init: { method: string; form?: Record<string, string> },
  retried = false,
): Promise<unknown> {
  const token = await partnerToken();
  const res = await fetchWithTimeout(`${base()}${path}`, {
    method:  init.method,
    headers: {
      token,
      ...(init.form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: init.form ? new URLSearchParams(init.form).toString() : undefined,
  });
  const data = (await res.json().catch(() => null)) as unknown;

  // A rejected token must not be reused for the rest of its TTL. The cache holds
  // one for 12 hours; if Gupshup invalidates it earlier — a partner password
  // change, a revoked session — every partner call after that failed for the
  // remainder of the window, and the only cure was restarting the process.
  // Clear it and retry ONCE with a fresh token.
  if ((res.status === 401 || res.status === 403) && !retried) {
    cachedToken = null;
    logger.warn({ path, status: res.status }, "gupshupOnboarding: partner token rejected — refreshing and retrying once");
    return partnerFetch(path, init, true);
  }

  if (!res.ok) {
    const detail = pickStr(data, "message", "status") ?? `HTTP ${res.status}`;
    throw new GupshupOnboardingError(`${init.method} ${path} failed: ${detail}`);
  }
  return data;
}

// ── Onboarding steps ────────────────────────────────────────────────────────────

/** Create a customer app pre-linked to our partner id → its appId. */
export async function createPartnerApp(name: string): Promise<{ appId: string; appName: string }> {
  const data = await partnerFetch(`/app`, { method: "POST", form: { name } });
  // Response may nest the app under `app` or return it flat.
  const appObj = (data as Record<string, unknown>)?.app ?? data;
  const appId  = pickStr(appObj, "id", "appId");
  if (!appId) throw new GupshupOnboardingError("create app: no appId in response");
  return { appId, appName: pickStr(appObj, "name", "appName") ?? name };
}

/** Point the app's inbound message/event callback at our webhook. */
export async function setAppCallbackUrl(appId: string, callbackUrl: string): Promise<void> {
  await partnerFetch(`/app/${encodeURIComponent(appId)}/callbackUrl`, {
    method: "PUT",
    form:   { callbackUrl },
  });
}

/** Generate the embedded-signup URL the customer opens to onboard their WABA. */
export async function generateEmbedLink(appId: string): Promise<string> {
  const data = await partnerFetch(`/app/${encodeURIComponent(appId)}/onboarding/embed/link`, {
    method: "GET",
  });
  const link = pickStr(data, "link", "url", "embedLink");
  if (!link) throw new GupshupOnboardingError("embed link: no URL in response");
  return link;
}

/** Fetch the app's API key (used as the `apikey` for Phase-2 message sends). */
export async function getAppApiKey(appId: string): Promise<string> {
  const data = await partnerFetch(`/app/${encodeURIComponent(appId)}/token`, { method: "GET" });
  // Commonly nested as { token: { token: "..." } }; tolerate a flat { token }.
  const nested = (data as Record<string, unknown>)?.token;
  const key = pickStr(nested, "token") ?? pickStr(data, "token", "apiKey", "apikey");
  if (!key) throw new GupshupOnboardingError("get app token: no API key in response");
  return key;
}

export interface GupshupAppDetails {
  live:  boolean;          // true once the WABA/number is provisioned and healthy
  phone: string | null;    // the customer's WhatsApp number (digits)
  name:  string | null;    // Gupshup app name
  wabaId: string | null;
}

/** Look up one app's live status + phone/WABA from the partner's app list. */
export async function getAppDetails(appId: string): Promise<GupshupAppDetails> {
  const data = await partnerFetch(`/account/api/partnerApps`, { method: "GET" });
  const listRaw =
    (data as Record<string, unknown>)?.partnerAppsList ??
    (data as Record<string, unknown>)?.partnerApps ??
    (Array.isArray(data) ? data : []);
  const list = Array.isArray(listRaw) ? (listRaw as Record<string, unknown>[]) : [];

  const app = list.find((a) => pickStr(a, "id", "appId") === appId);
  if (!app) return { live: false, phone: null, name: null, wabaId: null };

  const phone  = pickStr(app, "phone", "phoneNumber");
  const live   = Boolean(phone) && (pickStr(app, "live", "healthy", "status") ?? "").toLowerCase() !== "pending";
  return {
    live,
    phone:  phone ? phone.replace(/[^\d]/g, "") : null,
    name:   pickStr(app, "name", "appName") ?? null,
    wabaId: pickStr(app, "wabaId", "waba_id", "waba") ?? null,
  };
}

/**
 * Build the inbound webhook URL registered on a customer's Gupshup app.
 *
 * Takes the org's OWN ingestKey. The alternative — the shared-secret route —
 * authenticates every tenant with ONE deployment-wide secret, so anyone holding
 * it could post a message naming another customer's app and have it delivered
 * into that customer's inbox. A per-org key cannot be replayed across tenants,
 * and it is already what the self-serve flow hands out; the partner path must
 * not quietly put every 1-click customer on the weaker endpoint instead.
 */
export function inboundCallbackUrl(ingestKey: string): string {
  const base = env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  // The ingest key names the org but is public (every website widget embeds it),
  // so the URL also carries a per-org signed token — as a PATH segment, which no
  // provider can drop the way it might drop a query string. See gupshupCallbackAuth.ts.
  return `${base}/api/webhooks/gupshup/${ingestKey}/${gupshupCallbackToken(ingestKey)}`;
}

// ── Default templates (auto-created on connect so the owner does ZERO setup) ─────
// Hinglish, UTILITY category, TEXT type. The BODIES live in one shared module
// (@/messaging/whatsapp/defaultTemplates) because cloudApiChannel.ts needs the exact
// same copy to store a representative Message body — two copies would silently drift.
// elementName is the WhatsApp template name → stored in WhatsAppAccount.templates so
// pickTemplate() resolves it; its returned UUID id → providerConfig.templateIds so the
// Phase-2 Gupshup sender can reference it.

/** Alias kept so the Gupshup onboarding flow reads naturally at its call sites. */
export const DEFAULT_GUPSHUP_TEMPLATES = DEFAULT_TEMPLATES;
export { buildTemplateExample };
export type { TemplateKey, DefaultTemplate };

/**
 * Collapse per-template statuses into one org-level label.
 *
 * ⚠️ Takes CORE statuses only. This value flows into providerConfig.templateStatus,
 * which templatesPending() reads to DEFER first contact for every new lead. If the
 * completeness check counted booking templates too, shipping Phase 1 would have
 * flipped every already-approved org back to "pending" and delayed their leads
 * until Meta approved two templates they may never use. Booking approval is
 * tracked separately by summarizeBookingTemplateStatus().
 */
export function summarizeTemplateStatus(statuses: string[]): "approved" | "pending" | "rejected" {
  if (statuses.length === 0) return "pending";
  const norm = statuses.map((s) => s.toUpperCase());
  if (norm.some((s) => s === "REJECTED")) return "rejected";
  if (norm.length >= CORE_TEMPLATE_KEYS.length && norm.every((s) => s === "APPROVED")) return "approved";
  return "pending";
}

/**
 * Approval label for the BOOKING templates alone. Drives whether appointment
 * reminders are live or dormant — never whether the org can send at all, so a
 * rejected booking template can't take the core pipeline down with it.
 */
export function summarizeBookingTemplateStatus(statuses: string[]): "approved" | "pending" | "rejected" {
  if (statuses.length === 0) return "pending";
  const norm = statuses.map((s) => s.toUpperCase());
  if (norm.some((s) => s === "REJECTED")) return "rejected";
  if (norm.length >= BOOKING_TEMPLATE_KEYS.length && norm.every((s) => s === "APPROVED")) return "approved";
  return "pending";
}

type WaTemplateRow = { elementName?: string; id?: string; status?: string };

/** List the app's templates with their approval status. */
async function listTemplates(appId: string): Promise<WaTemplateRow[]> {
  const data = await partnerFetch(`/app/${encodeURIComponent(appId)}/templates`, { method: "GET" });
  const raw =
    (data as Record<string, unknown>)?.templates ??
    (data as Record<string, unknown>)?.templateList ??
    (Array.isArray(data) ? data : []);
  const list = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
  return list.map((t) => ({
    elementName: pickStr(t, "elementName", "templateName"),
    id:          pickStr(t, "id", "templateId"),
    status:      pickStr(t, "status"),
  }));
}

/** Submit one template (UTILITY/TEXT). Returns its id + status. */
async function createTemplate(appId: string, def: DefaultTemplate, languageCode: string): Promise<WaTemplateRow> {
  const data = await partnerFetch(`/app/${encodeURIComponent(appId)}/templates`, {
    method: "POST",
    form: {
      elementName:                 def.elementName,
      languageCode,
      category:                    "UTILITY",
      templateType:                "TEXT",
      vertical:                    "velolead",
      content:                     def.content,
      example:                     buildTemplateExample(def.content, def.samples),
      enableSample:                "true",
      allowTemplateCategoryChange: "true",
    },
  });
  const t = (data as Record<string, unknown>)?.template ?? data;
  return { elementName: def.elementName, id: pickStr(t, "id", "templateId"), status: pickStr(t, "status") };
}

export interface TemplateProvisionResult {
  /** elementNames keyed by template kind → WhatsAppAccount.templates */
  names:       Partial<Record<TemplateKey, string>>;
  /** elementName → Gupshup UUID → providerConfig.templateIds (Phase-2 send id) */
  templateIds: Record<string, string>;
  /** CORE approval label → providerConfig.templateStatus. Gates first contact. */
  status:      "approved" | "pending" | "rejected";
  /** BOOKING approval label → providerConfig.bookingTemplateStatus. Gates reminders only. */
  bookingStatus: "approved" | "pending" | "rejected";
}

/** Map an existing template list onto our defaults (no creation). */
function mapDefaults(rows: WaTemplateRow[]): TemplateProvisionResult {
  const names:       Partial<Record<TemplateKey, string>> = {};
  const templateIds: Record<string, string> = {};
  // Kept in SEPARATE buckets so a pending booking template can never make the
  // core pipeline look unready — see summarizeTemplateStatus.
  const coreStatuses:    string[] = [];
  const bookingStatuses: string[] = [];

  const isCore    = (k: TemplateKey) => (CORE_TEMPLATE_KEYS    as readonly string[]).includes(k);
  const isBooking = (k: TemplateKey) => (BOOKING_TEMPLATE_KEYS as readonly string[]).includes(k);

  for (const def of DEFAULT_GUPSHUP_TEMPLATES) {
    const row = rows.find((r) => r.elementName === def.elementName);
    if (!row) continue;
    names[def.key] = def.elementName;
    if (row.id) templateIds[def.elementName] = row.id;
    if (row.status) {
      if (isCore(def.key))    coreStatuses.push(row.status);
      if (isBooking(def.key)) bookingStatuses.push(row.status);
    }
  }

  return {
    names,
    templateIds,
    status:        summarizeTemplateStatus(coreStatuses),
    bookingStatus: summarizeBookingTemplateStatus(bookingStatuses),
  };
}

/**
 * Idempotently ensure all 3 default templates exist for the app, creating only the
 * missing ones, and return their names + ids + overall status. Per-template create
 * failures are logged and skipped (never throws) so a partial result still lets the
 * owner connect and retry later.
 */
export async function ensureDefaultTemplates(appId: string, languageCode: string): Promise<TemplateProvisionResult> {
  const existing = await listTemplates(appId); // throws only on a hard partner API failure
  const have = new Set(existing.map((r) => r.elementName));

  for (const def of DEFAULT_GUPSHUP_TEMPLATES) {
    if (have.has(def.elementName)) continue; // idempotent — never duplicate
    try {
      await createTemplate(appId, def, languageCode);
    } catch (err) {
      logger.error({ appId, template: def.elementName, err: String(err) }, "ensureDefaultTemplates: create failed — skipping");
    }
  }

  // Re-list so statuses/ids reflect both pre-existing and freshly-created templates.
  return mapDefaults(await listTemplates(appId));
}

/** Re-read approval status (and ids) for the app's default templates. */
export async function refreshDefaultTemplates(appId: string): Promise<TemplateProvisionResult> {
  return mapDefaults(await listTemplates(appId));
}
