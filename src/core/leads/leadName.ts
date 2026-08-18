/**
 * Is this lead "name" actually a name we can greet someone by?
 *
 * Lead names arrive from places that do not validate them: a WhatsApp profile
 * name the sender chose, a website form field, a portal export. In practice they
 * are often decorative or empty — "....", "-", "😊", a phone number, "N/A".
 * Interpolated straight into a greeting that produces:
 *
 *     "Namaste ....! 🙏"
 *
 * which is the first thing a real customer sees from a business that just paid
 * for this. A greeting with no name reads perfectly well; a greeting with a
 * broken one reads like a broken system.
 *
 * Rejecting is deliberately conservative: anything with two or more letters is
 * kept, because a genuinely short or unusual name must never be thrown away.
 */

/** Placeholder words people and systems type instead of leaving a field blank. */
const PLACEHOLDERS = new Set([
  "na", "n/a", "nil", "none", "null", "undefined", "unknown", "test",
  "customer", "user", "guest", "lead", "anonymous", "sir", "madam",
]);

/**
 * A usable FIRST name, or null when there isn't one.
 * Returns only the first word — "Namaste Rahul!" not "Namaste Rahul Kumar Sharma!".
 */
export function cleanLeadName(raw: string | null | undefined): string | null {
  if (!raw) return null;

  const first = raw.trim().split(/\s+/)[0] ?? "";
  // Strip leading/trailing junk so "....Rahul" still yields "Rahul" and "...."
  // yields nothing. Written without the /u flag to match the TS target, so the
  // letter class is spelled out rather than using \p{L}.
  const LETTER = "A-Za-zÀ-ɏऀ-ॿ"; // latin + accented + devanagari
  const cleaned = first
    .replace(new RegExp("^[^" + LETTER + "]+"), "")
    .replace(new RegExp("[^" + LETTER + "'-]+$"), "");

  if (cleaned.length < 2) return null;                       // "", ".", "R" — not greetable
  if (!new RegExp("[" + LETTER + "]{2}").test(cleaned)) return null; // two real letters
  if (PLACEHOLDERS.has(cleaned.toLowerCase())) return null;  // "N/A", "Test", "Customer"

  return cleaned;
}

/**
 * Name for a WhatsApp TEMPLATE parameter, which cannot be left empty — an
 * approved template has a fixed number of placeholders. Falls back to a neutral
 * honorific so "Namaste {{1}}!" still reads naturally as "Namaste ji!".
 */
export function templateGreetingName(raw: string | null | undefined, fallback = "ji"): string {
  return cleanLeadName(raw) ?? fallback;
}
