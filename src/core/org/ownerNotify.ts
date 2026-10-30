/**
 * Per-org owner-notification helpers (multi-tenant correctness).
 *
 * Each org stores its OWN owner WhatsApp number in
 * Organization.config.ownerWhatsappNumber. The global env.OWNER_WHATSAPP_NUMBER
 * is ONLY a last-resort default — callers pass it in as `envDefault`, it is never
 * the primary routing target.
 *
 * No DB / env / queue imports here so this stays trivially unit-testable.
 */

/**
 * Normalise any Indian WhatsApp number to send/compare-ready digits with the
 * country code and no "+":  "+91 98765-43210" → "919876543210".
 * Returns "" when the input has no usable digits.
 */
export function normalizeWaNumber(raw: string | null | undefined): string {
  if (!raw) return "";
  let d = raw.replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("0091")) d = d.slice(2);                       // 0091XXXXXXXXXX → 91XXXXXXXXXX
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);  // 0XXXXXXXXXX     → XXXXXXXXXX
  if (d.length === 10 && /^[6-9]/.test(d)) d = "91" + d;          // bare 10-digit mobile → prepend 91
  return d;
}

/**
 * Resolve the WhatsApp number that should receive an org's owner alerts.
 * Priority: per-org config.ownerWhatsappNumber → envDefault (last resort) → null.
 *
 * This is the number the owner TYPED. Anything that actually MESSAGES the owner
 * must use resolveOwnerAlertPhone below, which also refuses the business number.
 */
export function resolveOwnerWhatsappNumber(
  orgConfig: unknown,
  envDefault: string,
): string | null {
  const fromConfig = (orgConfig as Record<string, unknown> | null)?.ownerWhatsappNumber;
  if (typeof fromConfig === "string" && fromConfig.trim()) {
    return normalizeWaNumber(fromConfig);
  }
  const fallback = normalizeWaNumber(envDefault);
  return fallback || null;
}

/** The parts of an org's WhatsApp connection that carry its business number. */
export interface BusinessNumberSource {
  displayPhoneNumber?: string | null;
  providerConfig?:     unknown; // Gupshup stores the business number as sourceNumber
}

/**
 * Every form of the org's BUSINESS WhatsApp number we know, normalised. The one
 * definition — the settings guard and every owner send read it from here.
 */
export function businessNumbersOf(wa: BusinessNumberSource | null | undefined): string[] {
  if (!wa) return [];
  const cfg = wa.providerConfig && typeof wa.providerConfig === "object" && !Array.isArray(wa.providerConfig)
    ? (wa.providerConfig as Record<string, unknown>)
    : null;
  return [
    wa.displayPhoneNumber,
    typeof cfg?.sourceNumber === "string" ? cfg.sourceNumber : null,
  ]
    .map((n) => normalizeWaNumber(n ?? ""))
    .filter(Boolean);
}

/** True when the owner's alert number IS the business number. */
export function ownerNumberIsBusinessNumber(
  orgConfig:  unknown,
  envDefault: string,
  wa:         BusinessNumberSource | null | undefined,
): boolean {
  const owner = resolveOwnerWhatsappNumber(orgConfig, envDefault);
  return !!owner && businessNumbersOf(wa).includes(owner);
}

/**
 * The number to actually MESSAGE the owner on — or null.
 *
 * WhatsApp will not deliver a message from a number to itself. An owner with one
 * WhatsApp number can end up with it in both places (onboarding saves the owner
 * number before WhatsApp is connected, and the business number is often the only
 * one they have). Sending there would fail on every alert, nudge and notice, so
 * it resolves to null instead and each caller takes its existing no-owner-number
 * path — for the hot-lead alert, that is email.
 */
export function resolveOwnerAlertPhone(
  orgConfig:  unknown,
  envDefault: string,
  wa:         BusinessNumberSource | null | undefined,
): string | null {
  return ownerNumberIsBusinessNumber(orgConfig, envDefault, wa)
    ? null
    : resolveOwnerWhatsappNumber(orgConfig, envDefault);
}
