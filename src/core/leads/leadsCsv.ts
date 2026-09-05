/**
 * Render a customer's leads as CSV.
 *
 * WHY THIS EXISTS
 * "What happens to my data if you disappear?" is the first question an agency
 * asks a vendor it has never heard of, and until now the honest answer was "you
 * ask me for it". A one-click export is the answer that costs them nothing to
 * verify, and it is the same answer whether they are evaluating us or leaving.
 *
 * Pure and DB-free on purpose: the route fetches the rows, this file decides
 * what the file looks like, and the escaping rules below can be unit-tested
 * without a database.
 */

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * Excel and Google Sheets treat a cell opening with = + - @ as a FORMULA, and
 * a tab or carriage return can smuggle one past a naive check. Lead names and
 * messages come from public website forms, so an attacker can put
 * `=HYPERLINK("http://evil","click")` — or worse — into a cell that an agency
 * later opens on their own machine. Neither quoting nor comma-escaping stops
 * it; only breaking the leading character does.
 *
 * A leading apostrophe is the standard fix: both Excel and Sheets read the rest
 * as literal text and do not display the apostrophe itself.
 */
function neutraliseFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** One CSV field: formula-safe, then quoted if it contains anything structural. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = neutraliseFormula(String(value));
  // Quote when the field carries a delimiter, a quote, a line break or a tab.
  // The comma is the obvious one — a lead who typed a comma in their name would
  // otherwise shift every later column. The tab is defensive: some importers
  // trim leading whitespace in an UNQUOTED field, which would strip a leading
  // tab and leave the neutralising apostrophe doing less than it looks like it
  // is doing. Quoting removes that whole class of parser disagreement.
  if (/[",\r\n\t]/.test(raw)) return `"${raw.replace(/"/g, '""')}"`;
  return raw;
}

/** "2026-09-05 18:42" in IST. Blank for a missing date. */
export function istStamp(d: Date | null | undefined): string {
  if (!d) return "";
  const shifted = new Date(d.getTime() + IST_OFFSET_MS);
  return shifted.toISOString().replace("T", " ").slice(0, 16);
}

/** Seconds between capture and first reply, as a readable duration. */
export function responseTime(createdAt: Date, firstResponseAt: Date | null | undefined): string {
  if (!firstResponseAt) return "";
  const s = Math.max(0, Math.round((firstResponseAt.getTime() - createdAt.getTime()) / 1000));
  if (s < 60)   return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** A lead as the export sees it — only the columns a customer would want. */
export interface ExportableLead {
  createdAt:          Date;
  name:               string | null;
  phone:              string | null;
  email:              string | null;
  status:             string;
  score:              string | null;
  reachabilityStatus: string;
  firstResponseAt:    Date | null;
  qualifiedAt:        Date | null;
  source:             { name: string | null; type: string } | null;
  assignedTo:         { name: string | null; email: string } | null;
}

export const CSV_HEADERS = [
  "Captured (IST)",
  "Name",
  "Phone",
  "Email",
  "Source",
  "Status",
  "Classification",
  "Phone check",
  "First reply (IST)",
  "Response time",
  "Qualified (IST)",
  "Assigned to",
] as const;

function row(l: ExportableLead): string {
  return [
    istStamp(l.createdAt),
    l.name,
    l.phone,
    l.email,
    l.source ? (l.source.name ?? l.source.type) : "",
    l.status,
    l.score ?? "",
    l.reachabilityStatus,
    istStamp(l.firstResponseAt),
    responseTime(l.createdAt, l.firstResponseAt),
    istStamp(l.qualifiedAt),
    l.assignedTo ? (l.assignedTo.name ?? l.assignedTo.email) : "",
  ].map(csvCell).join(",");
}

/**
 * The complete file body.
 *
 * The leading ﻿ is a UTF-8 byte-order mark. Without it Excel on Windows
 * decodes the file as the system codepage, and every Hindi or Hinglish name
 * — most of them, for this product — opens as mojibake. The customer's first
 * impression of their own data should not be garbage characters.
 *
 * CRLF line endings for the same reason: it is what spreadsheet software on
 * Windows expects, and RFC 4180 specifies it.
 */
export function buildLeadsCsv(leads: ExportableLead[]): string {
  const lines = [CSV_HEADERS.join(","), ...leads.map(row)];
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** `velolead-leads-sharma-modular-2026-09-05.csv` — safe on every filesystem. */
export function csvFilename(orgName: string, now: Date = new Date()): string {
  const slug = orgName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "leads";
  const day = new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  return `velolead-leads-${slug}-${day}.csv`;
}
