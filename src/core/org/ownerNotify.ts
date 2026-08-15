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
