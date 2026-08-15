/**
 * Inbound-email provider adapter.
 *
 * Different inbound-email providers POST a DIFFERENT JSON shape for the same
 * forwarded email. This normaliser maps the common shapes to the ONE canonical
 * shape the /api/webhooks/lead-email route expects:
 *
 *   { to, from, subject, text, html, headers }   // headers: Record<string,string>
 *
 * Supported in:
 *   • Canonical / standard parsed-email  — { from, to, subject, text, html, headers }
 *       (`to` may be a string OR an array; `headers` is an object)
 *   • Resend Inbound  — same standard shape, sometimes wrapped as
 *       { type: "email.received", data: { ... } }
 *   • Postmark Inbound — PascalCase: { From/FromFull, To/ToFull, Subject,
 *       TextBody, HtmlBody, MessageID, Headers: [{ Name, Value }] }
 *
 * Pure function — no I/O, never throws. Unknown shapes return {} so the route's
 * zod check (which requires `to`) cleanly rejects them with a 422.
 */

export interface CanonicalInboundEmail {
  to?:      string;
  from?:    string;
  subject?: string;
  text?:    string;
  html?:    string;
  headers?: Record<string, string>;
}

export function normalizeInboundEmail(raw: unknown): CanonicalInboundEmail {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;

  // Resend wraps the inbound event as { type: "email.received", data: {...} }.
  const body =
    obj.type === "email.received" && obj.data && typeof obj.data === "object"
      ? (obj.data as Record<string, unknown>)
      : obj;

  // Postmark — PascalCase body fields + Headers as an array of { Name, Value }.
  if ("TextBody" in body || "HtmlBody" in body || "FromFull" in body || "ToFull" in body) {
    return fromPostmark(body);
  }

  // Resend / canonical / any standard parsed-email shape.
  return fromStandard(body);
}

// ── Standard / Resend / canonical ─────────────────────────────────────────────

function fromStandard(b: Record<string, unknown>): CanonicalInboundEmail {
  return {
    to:      firstAddr(b.to),
    from:    firstAddr(b.from),
    subject: asStr(b.subject),
    text:    asStr(b.text),
    html:    asStr(b.html),
    headers: asHeaderMap(b.headers),
  };
}

// ── Postmark ──────────────────────────────────────────────────────────────────

function fromPostmark(b: Record<string, unknown>): CanonicalInboundEmail {
  const headers = headersArrayToMap(b.Headers);

  // Surface the provider Message-ID for dedup if the header isn't already present.
  const msgId = asStr(b.MessageID);
  if (msgId && !hasHeader(headers, "message-id")) {
    headers["Message-ID"] = msgId.startsWith("<") ? msgId : `<${msgId}>`;
  }

  return {
    from:    asStr(b.From) ?? firstAddr(b.FromFull),
    to:      asStr(b.To)   ?? firstAddr(b.ToFull),
    subject: asStr(b.Subject),
    text:    asStr(b.TextBody),
    html:    asStr(b.HtmlBody),
    headers,
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function asStr(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

/**
 * Pull a single address string from the many shapes providers use for to/from:
 * a plain string, an array of strings, or {Email}/{email} objects (and arrays of).
 */
function firstAddr(v: unknown): string | undefined {
  if (typeof v === "string") return v.length > 0 ? v : undefined;

  if (Array.isArray(v)) {
    return v.length ? firstAddr(v[0]) : undefined;
  }

  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return asStr(o.Email) ?? asStr(o.email);
  }

  return undefined;
}

/** A headers object whose values are all strings (drops non-string values). */
function asHeaderMap(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === "string") out[k] = val;
    }
  }
  return out;
}

/** Postmark Headers: [{ Name, Value }] → { Name: Value }. */
function headersArrayToMap(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(v)) {
    for (const h of v) {
      if (h && typeof h === "object") {
        const name  = asStr((h as Record<string, unknown>).Name);
        const value = asStr((h as Record<string, unknown>).Value);
        if (name && value) out[name] = value;
      }
    }
  }
  return out;
}

/** Case-insensitive header presence check. */
function hasHeader(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}
