/**
 * Per-org WhatsApp send credentials + the "prefer org, fall back to env" resolver.
 *
 * The messaging layer stays DB-free: callers (pipeline / web actions) fetch the
 * org's creds via getOrgWhatsAppCreds(orgId) and pass them in. These helpers turn
 * those creds (or the global env fallback) into the concrete transport every
 * WhatsApp sender needs — phoneNumberId + accessToken + template language.
 *
 * Multi-tenant rule: when an org has its OWN creds we ALWAYS use them, so one
 * org's lead is never messaged from another org's number. The global env.WHATSAPP_*
 * is a DEV/TEST fallback only (removed in a later step).
 */
import { env } from "@/lib/env";

/** Per-org WhatsApp creds, as returned by getOrgWhatsAppCreds (structurally). */
export interface WhatsAppSendCreds {
  phoneNumberId:     string;
  accessToken:       string;
  templates?:        unknown;          // { leadReply, followUp, ownerAlert } names, or null
  templateLanguage?: string | null;
  provider?:         string;           // send transport; absent/"meta_cloud" → Meta Cloud API
  providerConfig?:   unknown;          // BSP-specific non-secret config (null for meta_cloud)
}

/** Concrete transport actually used to call the Graph API. */
export interface ResolvedWaTransport {
  phoneNumberId:    string;
  accessToken:      string;
  templateLanguage: string;
}

/**
 * Resolve the transport to use: the org's own creds win; otherwise the global env
 * (dev/test). Returns null when NEITHER is configured — callers must then log+skip
 * (never crash, never send from a wrong identity).
 */
export function resolveWaTransport(creds?: WhatsAppSendCreds | null): ResolvedWaTransport | null {
  if (creds?.phoneNumberId && creds.accessToken) {
    const lang = typeof creds.templateLanguage === "string" ? creds.templateLanguage.trim() : "";
    return {
      phoneNumberId:    creds.phoneNumberId,
      accessToken:      creds.accessToken,
      templateLanguage: lang || env.WHATSAPP_TEMPLATE_LANGUAGE || "en",
    };
  }
  // ── The deployment-wide number: DEVELOPMENT ONLY ──────────────────────────
  //
  // In production this fallback breaks tenant identity in both directions. An
  // org whose own credentials are missing — most realistically because its token
  // failed to decrypt after a key rotation, which getOrgWhatsAppCreds turns into
  // a null — would have its lead messaged from OUR number instead of the
  // business the lead actually enquired with. The lead then replies to that
  // number, and inbound resolution keys off the business number, so the reply
  // can land in whichever org owns it — a different tenant.
  //
  // Nothing in the env schema stops WHATSAPP_PHONE_NUMBER_ID being set in
  // production, so the guard has to live here. Returning null instead makes the
  // caller write a FAILED event and leaves the lead visibly stuck, which is the
  // behaviour this codebase chooses everywhere else: fail closed, stay visible.
  if (process.env.NODE_ENV === "production") return null;

  if (env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_ACCESS_TOKEN) {
    return {
      phoneNumberId:    env.WHATSAPP_PHONE_NUMBER_ID,
      accessToken:      env.WHATSAPP_ACCESS_TOKEN,
      templateLanguage: env.WHATSAPP_TEMPLATE_LANGUAGE || "en",
    };
  }
  return null;
}

/** True when a WhatsApp send is possible from either the org's creds or env. */
export function hasWhatsApp(creds?: WhatsAppSendCreds | null): boolean {
  return resolveWaTransport(creds) !== null;
}

/**
 * True for a Meta org whose templates Velolead created. This explicit marker is what
 * separates it from a manually connected meta_cloud org, whose templates are its own
 * and whose sends must never wait on a status we do not track.
 */
export function isManagedMetaConfig(providerConfig: unknown): boolean {
  if (!providerConfig || typeof providerConfig !== "object" || Array.isArray(providerConfig)) return false;
  return (providerConfig as Record<string, unknown>).managedTemplates === true;
}

/** Do we track template approval for these creds? Gupshup always, Meta only if managed. */
function tracksTemplateStatus(creds?: WhatsAppSendCreds | null): boolean {
  if (creds?.provider === "gupshup") return true;
  return creds?.provider === "meta_cloud" && isManagedMetaConfig(creds.providerConfig);
}

/**
 * How many 10-minute waits first contact gets before it stops re-queuing. Meta says
 * review can take up to 24 hours, so a managed Meta org waits a little over that.
 * Everyone else keeps the existing limit of about 3 hours.
 */
export function maxTemplateWaitAttempts(creds?: WhatsAppSendCreds | null): number {
  return creds?.provider === "meta_cloud" && isManagedMetaConfig(creds.providerConfig) ? 150 : 18;
}

/**
 * True when this org's WhatsApp templates are NOT yet usable for a business-initiated
 * (template) send. True for a Gupshup org, or a Meta org Velolead provisioned, whose
 * templates are still pending/rejected approval (providerConfig.templateStatus !== "approved").
 *
 * Conservative by design: manually connected meta_cloud orgs, and Gupshup orgs we never
 * auto-provisioned (no templateStatus), return FALSE — so this never blocks an org that
 * manages its own approved templates. Callers use it to log+skip first-contact and retry
 * once approved.
 */
export function templatesPending(creds?: WhatsAppSendCreds | null): boolean {
  if (!tracksTemplateStatus(creds)) return false;
  const cfg = creds?.providerConfig;
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return false;
  const status = (cfg as Record<string, unknown>).templateStatus;
  if (typeof status !== "string") return false;
  const s = status.toLowerCase();
  // SELF_MANAGED = the owner created the templates in their own Gupshup account
  // and told us so. We have no partner access to that account, so we cannot poll
  // for approval — and deferring their leads forever on a status we can never
  // read would be worse than trying. Treat it as usable, exactly like approved.
  return s !== "approved" && s !== TEMPLATE_STATUS_SELF_MANAGED;
}

/** Set when the owner confirms they created the templates in their own Gupshup app. */
export const TEMPLATE_STATUS_SELF_MANAGED = "self_managed";

/**
 * Set when auto-provisioning was ATTEMPTED and failed.
 *
 * Distinct from "pending", which means Meta is reviewing templates that really
 * were submitted. Recording a failed attempt as "pending" told the owner to wait
 * for an approval that could never arrive: nothing had been submitted, the
 * refresh button had nothing to find, and their leads were deferred in the
 * meantime. Deferring is still correct — there are genuinely no templates to send
 * with — but the message has to say what actually happened.
 */
export const TEMPLATE_STATUS_PROVISION_FAILED = "provision_failed";

/**
 * True when this org's BOOKING templates are usable for a template send.
 *
 * Deliberately separate from templatesPending(): a pending booking template must
 * never block first contact, and an unapproved one must only make appointment
 * REMINDERS go quiet. Mirrors templatesPending's conservatism — an org we did not
 * auto-provision (manual meta_cloud, or manually-connected Gupshup) is assumed to own its
 * templates and returns true; if that assumption is wrong the send simply fails and
 * sendAppointmentReminder logs and skips, which is the same end state.
 */
export function bookingTemplatesApproved(creds?: WhatsAppSendCreds | null): boolean {
  if (!tracksTemplateStatus(creds)) return true;
  const cfg = creds?.providerConfig;
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return true;
  const status = (cfg as Record<string, unknown>).bookingTemplateStatus;
  if (typeof status !== "string") return true; // never provisioned → don't block
  const s = status.toLowerCase();
  // self_managed counts here EXACTLY as it does in templatesPending. It did not,
  // and the two readers disagreeing meant an owner who confirmed their templates
  // had working first contact and appointment reminders permanently off — no
  // error, no banner, just no reminder ever sent. The finish-setup checklist now
  // hands them the two booking templates as well, so the confirmation covers both.
  return s === "approved" || s === TEMPLATE_STATUS_SELF_MANAGED;
}

/**
 * Pick a per-org template NAME by kind from the org's templates JSON. Returns
 * undefined when the org didn't configure one, so the caller can fall back to its
 * env default.
 */
export function pickTemplate(
  creds: WhatsAppSendCreds | null | undefined,
  kind: "leadReply" | "followUp" | "ownerAlert" | "appointmentConfirmed" | "appointmentReminder",
): string | undefined {
  const t = creds?.templates;
  if (t && typeof t === "object" && !Array.isArray(t)) {
    const v = (t as Record<string, unknown>)[kind];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}
