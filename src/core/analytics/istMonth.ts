/**
 * Calendar months, in IST.
 *
 * Everything a customer sees — "this month's leads", the month picker, the
 * per-rep totals — must line up with the month their BILL is counted in, and
 * billing has used IST since startOfBillingMonth() was fixed. Analytics did not:
 * it built months from toISOString(), which is UTC.
 *
 * The gap is the five and a half hours after IST midnight. At 02:00 IST on the
 * 1st, UTC is still the last day of the previous month, so the dashboard opened
 * on the PREVIOUS month and every lead that arrived in those hours was counted
 * against it — while billing counted the same lead in the new one. The owner's
 * dashboard and their invoice disagreed, and nothing in either explained why.
 *
 * India has no DST, so a fixed offset is exact — the same constant used for
 * booking slots, nudge quiet hours and the billing month.
 */

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** The current IST calendar month, as "YYYY-MM". */
export function currentIstMonth(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 7);
}

/** True for a well-formed "YYYY-MM". */
export function isValidMonth(m?: string): m is string {
  return typeof m === "string" && /^\d{4}-\d{2}$/.test(m);
}

/**
 * The real UTC instants bounding an IST calendar month.
 *
 * `from` is midnight IST on the 1st; `to` is the last millisecond before
 * midnight IST on the 1st of the next month. Both are genuine instants, so they
 * can be compared against createdAt directly.
 */
export function istMonthRange(month: string): { from: Date; to: Date } {
  const [y, m] = month.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1) - IST_OFFSET_MS);
  const to   = new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS - 1);
  return { from, to };
}

/** Step an IST month string by `delta` months. */
export function shiftIstMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  // Day 15 keeps the arithmetic away from month-length edges entirely.
  const d = new Date(Date.UTC(y, m - 1 + delta, 15));
  return d.toISOString().slice(0, 7);
}

/** "August 2026" — for headings and the month picker. */
export function formatIstMonth(month: string): string {
  const { from } = istMonthRange(month);
  return new Date(from.getTime() + IST_OFFSET_MS).toLocaleDateString("en-IN", {
    month: "long",
    year:  "numeric",
    timeZone: "UTC", // `from + offset` is already IST wall-clock
  });
}
