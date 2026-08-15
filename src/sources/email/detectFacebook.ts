/**
 * Facebook Lead Ads detector for the Email-to-Lead bridge.
 *
 * Businesses auto-forward their Facebook lead notification emails to their
 * Velolead inbox, so the `from` header is usually the OWNER's own address
 * (gmail, etc.), NOT notification@facebookmail.com. The Meta fingerprints
 * (facebookmail.com sender/links, "Meta Business Suite", "You have a new
 * lead", form/campaign/ad labels) survive inside the forwarded SUBJECT +
 * TEXT + HTML body, so we scan those — never the `from` header alone.
 *
 * Pure function: no I/O, no DB, never throws. The downstream AI parser stays
 * format-agnostic; this only flags "is this a Facebook lead?" and lifts the
 * Meta campaign metadata when present.
 */

export interface FacebookMeta {
  formName?: string;
  campaignName?: string;
  adName?: string;
  pageName?: string;
}

export function detectFacebook(input: {
  from?: string | null;
  subject?: string | null;
  text?: string | null;
  html?: string | null;
}): { isFacebook: boolean; meta: FacebookMeta | null } {
  // Combined haystack for detection (raw, including the `from` header — a
  // facebookmail.com sender is still a strong signal if it does survive).
  const haystack = [input.from, input.subject, input.text, input.html]
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .join("\n")
    .toLowerCase();

  const STRONG_SIGNALS = [
    "facebookmail.com",
    "business.facebook.com",
    "meta business suite",
    "leadgen",
    "you have a new lead",
    "new lead from",
  ];

  const isFacebook = STRONG_SIGNALS.some((s) => haystack.includes(s));
  if (!isFacebook) return { isFacebook: false, meta: null };

  // Extract metadata from a tag-free view of subject + text + html so HTML
  // markup never leaks into captured values.
  const source = [input.subject, input.text, stripHtml(input.html)]
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .join("\n");

  const meta: FacebookMeta = {};
  const formName = extractLabel(source, ["form name", "form"]);
  const campaignName = extractLabel(source, ["campaign name", "campaign"]);
  const adName = extractLabel(source, ["ad name", "ad set", "ad"]);
  const pageName =
    extractLabel(source, ["page name", "page"]) ?? extractAfter(source, "new lead from");

  if (formName) meta.formName = formName;
  if (campaignName) meta.campaignName = campaignName;
  if (adName) meta.adName = adName;
  if (pageName) meta.pageName = pageName;

  return { isFacebook: true, meta };
}

/**
 * Best-effort "Label: value" lookup. Tries each label variant in order and
 * returns the first non-empty value, captured up to end-of-line. Tolerant of
 * missing labels — returns undefined rather than throwing.
 */
function extractLabel(source: string, labels: string[]): string | undefined {
  for (const label of labels) {
    // [ \t] (not \s) so the label and separator stay on one line — otherwise
    // "...new lead\n----" lets "ad" + newline + "-" match across lines. \b
    // stops "ad" matching inside "lead".
    const re = new RegExp(`\\b${escapeRegExp(label)}[ \\t]*[:\\-][ \\t]*(.+)`, "i");
    const m = source.match(re);
    const value = m && clean(m[1]);
    if (value) return value;
  }
  return undefined;
}

/** Capture the words following a phrase like "new lead from", up to end-of-line. */
function extractAfter(source: string, phrase: string): string | undefined {
  const re = new RegExp(`${escapeRegExp(phrase)}[ \\t]+(.+)`, "i");
  const m = source.match(re);
  return (m && clean(m[1])) || undefined;
}

/** Trim a captured value to a single line and strip trailing punctuation. */
function clean(raw: string): string {
  return raw
    .split(/[\r\n|]/)[0]
    .replace(/^["'\s]+|["'\s.!]+$/g, "")
    .trim();
}

function stripHtml(html?: string | null): string {
  if (!html) return "";
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
