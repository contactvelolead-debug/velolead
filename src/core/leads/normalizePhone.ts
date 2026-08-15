/**
 * Single source of truth for phone normalisation across EVERY lead source
 * (website form, Meta, IndiaMART, Google Ads, Email-to-Lead, manual add).
 *
 * Goal: whatever a source hands us, store ONE consistent shape so WhatsApp / call /
 * dedup behave identically everywhere. Indian 10-digit numbers become +91XXXXXXXXXX;
 * numbers that already carry a country code are preserved. Unusable input → null
 * (the lead is still kept; it just has no phone → handled as "email this lead yourself").
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  const hadPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, ""); // keep digits only

  if (digits.length < 10) return null; // too short to be a real phone

  // Already international (had a leading +): keep its country code.
  if (hadPlus) return "+" + digits;

  // Bare 10-digit Indian mobile → +91.
  if (digits.length === 10) return "+91" + digits;

  // 11-digit starting with a trunk 0 (0XXXXXXXXXX) → drop the 0, treat as Indian.
  if (digits.length === 11 && digits.startsWith("0")) return "+91" + digits.slice(1);

  // 12-digit starting 91 (already 91XXXXXXXXXX) → +91…
  if (digits.length === 12 && digits.startsWith("91")) return "+" + digits;

  // Anything longer: assume it already includes a country code.
  return "+" + digits;
}
