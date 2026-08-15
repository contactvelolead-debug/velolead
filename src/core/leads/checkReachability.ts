/**
 * Lead reachability heuristics — no external API calls, runs in < 1 ms.
 *
 * Two editable constant blocks at the top control what gets flagged.
 * Add entries there; never edit the logic below unless the rules change.
 */

// ── EDITABLE: disposable / throwaway email domains ────────────────────────────
// Add any domain that issues anonymous throw-away addresses.
export const DISPOSABLE_DOMAINS: ReadonlySet<string> = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "guerrillamail.info",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamail.de",
  "tempmail.com",
  "temp-mail.org",
  "throwaway.email",
  "yopmail.com",
  "yopmail.fr",
  "sharklasers.com",
  "spam4.me",
  "dispostable.com",
  "fakeinbox.com",
  "trashmail.com",
  "trashmail.me",
  "trashmail.net",
  "maildrop.cc",
  "discard.email",
  "getairmail.com",
  "10minutemail.com",
  "10minutemail.net",
  "mailnesia.com",
  "spamgourmet.com",
  "mytemp.email",
  "tempr.email",
  "getnada.com",
  "mohmal.com",
]);

// ── EDITABLE: exact 10-digit strings that are obviously fake ──────────────────
// These are sequential or keyboard-pattern numbers that no real person has.
export const SEQUENTIAL_NUMBERS: ReadonlySet<string> = new Set([
  "0123456789",
  "1234567890",
  "9876543210",
  "0987654321",
]);

// ── types ─────────────────────────────────────────────────────────────────────

export interface ReachabilityResult {
  status: "VALID" | "SUSPECT" | "UNKNOWN";
  reason: string;
}

// ── internal helpers ──────────────────────────────────────────────────────────

/**
 * Strip formatting and country-code prefixes to get a bare 10-digit Indian
 * mobile number.  Returns null if the input cannot be reduced to 10 digits.
 */
function normalizeIndianMobile(raw: string): string | null {
  let digits = raw.replace(/\D/g, ""); // strip spaces, dashes, parens, +

  // Drop country-code prefixes: 0091…, 91… (12 digits), 0… (11 digits)
  if (digits.startsWith("0091")) digits = digits.slice(4);
  else if (digits.startsWith("91") && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith("0") && digits.length === 11) digits = digits.slice(1);

  return digits.length === 10 ? digits : null;
}

/**
 * Minimum run of the SAME digit that marks a number as fake.
 *
 * 6 is deliberate. The laziest fake in an Indian lead form is a valid-looking
 * first digit followed by zeros — 9000000000, 7000000000 — which passes every
 * other rule here (not all-identical, not sequential, not a repeating block).
 * A genuine mobile essentially never carries a 6+ run of one digit, and the cost
 * of a false positive is only a ⚠ badge and lower ranking, never a blocked send.
 */
const MAX_IDENTICAL_RUN = 6;

/** True if the 10-digit string matches a known fake-number pattern. */
function fakePhoneReason(digits: string): string | null {
  // All identical digits: 9999999999, 8888888888, …
  if (/^(.)\1+$/.test(digits)) return "all digits identical";

  // Known sequential keyboard patterns
  if (SEQUENTIAL_NUMBERS.has(digits)) return "sequential number pattern";

  // Repeating 2-digit block × 5: 9898989898, 1212121212, …
  if (/^(.{2})\1{4}$/.test(digits)) return "repeating 2-digit block";

  // Repeating 5-digit block × 2: 1234512345, …
  if (/^(.{5})\1$/.test(digits)) return "repeating 5-digit block";

  // A long run of one digit ANYWHERE: 9000000000, 7000000000, 9812222222.
  // Checked anywhere rather than only at the end so 9000000123 is caught too.
  const run = new RegExp(`(\\d)\\1{${MAX_IDENTICAL_RUN - 1},}`).exec(digits);
  if (run) return `${run[0].length} identical digits in a row`;

  return null;
}

function checkPhone(raw: string): ReachabilityResult {
  const digits = normalizeIndianMobile(raw);

  if (!digits) {
    return { status: "SUSPECT", reason: `phone "${raw}" cannot be normalised to 10 digits` };
  }

  // Indian mobile numbers start with 6, 7, 8, or 9
  if (!/^[6-9]/.test(digits)) {
    return { status: "SUSPECT", reason: `phone does not start with 6–9 (not a mobile): ${digits}` };
  }

  const fake = fakePhoneReason(digits);
  if (fake) {
    return { status: "SUSPECT", reason: `phone matches fake-number pattern (${fake}): ${digits}` };
  }

  return { status: "VALID", reason: `phone is a plausible Indian mobile (+91 ${digits})` };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Base names of the disposable services above, derived rather than hand-listed so
 * the two can never drift apart — add a domain to DISPOSABLE_DOMAINS and its base
 * is covered automatically.
 *
 * Why bases and not exact domains: throwaway services run the SAME brand across
 * many TLDs (mailinator.com / .net, temp-mail.org / .io / .live, …). An exact
 * full-domain match catches whichever TLD happened to be listed and silently
 * passes every sibling — which is exactly how mailinator.net and temp-mail.io
 * were reaching owners as "valid".
 */
const DISPOSABLE_BASES: ReadonlySet<string> = (() => {
  const bases = new Set<string>();
  // forEach rather than spread — the TS target here predates downlevel iteration.
  DISPOSABLE_DOMAINS.forEach((d) => bases.add(d.split(".")[0]));
  return bases;
})();

/**
 * True when any label of the domain is a known throwaway brand. Checking every
 * label except the final TLD covers subdomains (mail.mailinator.com) and
 * multi-part TLDs (mailinator.co.uk) without needing a public-suffix list.
 * Matching is per-label and exact, so "discard-solutions.com" is NOT flagged.
 */
function isDisposableDomain(domain: string): boolean {
  if (DISPOSABLE_DOMAINS.has(domain)) return true; // exact hit, cheapest path
  const labels = domain.split(".");
  return labels.slice(0, -1).some((label) => DISPOSABLE_BASES.has(label));
}

function checkEmail(raw: string): ReachabilityResult {
  if (!EMAIL_RE.test(raw)) {
    return { status: "SUSPECT", reason: `invalid email syntax: ${raw}` };
  }

  const domain = raw.split("@")[1].toLowerCase();
  if (isDisposableDomain(domain)) {
    return { status: "SUSPECT", reason: `disposable email domain: ${domain}` };
  }

  return { status: "VALID", reason: `email passed all checks` };
}

// ── public API ────────────────────────────────────────────────────────────────

/**
 * Check how reachable a lead is, purely from the data they provided.
 *
 * Rules:
 *  - If phone is present and suspect → SUSPECT (phone is needed for the call).
 *  - If email is present and suspect → SUSPECT.
 *  - If at least one contact method passes → VALID.
 *  - No phone and no email → UNKNOWN.
 *
 * Does NOT skip responding to SUSPECT leads — just records the flag so the
 * ranking step can deprioritise them later.
 */
export function checkReachability(lead: {
  phone?: string | null;
  email?: string | null;
}): ReachabilityResult {
  if (lead.phone) {
    const r = checkPhone(lead.phone);
    if (r.status === "SUSPECT") return r;
  }

  if (lead.email) {
    const r = checkEmail(lead.email);
    if (r.status === "SUSPECT") return r;
  }

  if (lead.phone || lead.email) {
    return { status: "VALID", reason: "contact details passed all checks" };
  }

  return { status: "UNKNOWN", reason: "no phone or email provided" };
}
