/**
 * Resend Inbound → the Email-to-Lead pipeline.
 *
 * Resend's `email.received` webhook carries only metadata and the email's id
 * ("Webhooks do not include the email body, headers, or attachments"), so the
 * body is fetched from the Receiving API: GET /emails/receiving/{id}.
 *
 * Resend's managed receiving domain (<id>.resend.app) accepts any address with
 * no DNS setup, so INBOUND_EMAIL_DOMAIN can point straight at it and every
 * business gets leads-<ingestKey>@<id>.resend.app.
 */
import { env } from "@/lib/env";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import type { InboundLeadEmail } from "@/sources/email/processLeadEmail";

/** The fields we use from GET /emails/receiving/{id}. Typed loosely: it is external input. */
export interface ResendReceivedEmail {
  id?:           unknown;
  to?:           unknown;
  from?:         unknown;
  subject?:      unknown;
  text?:         unknown;
  html?:         unknown;
  headers?:      unknown;
  message_id?:   unknown;
  received_for?: unknown;
}

/** Fetch the full received email. Throws on any non-2xx so the caller can ask for a retry. */
export async function fetchResendReceivedEmail(emailId: string): Promise<ResendReceivedEmail> {
  const res = await fetchWithTimeout(
    `https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`,
    { headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } },
  );
  if (!res.ok) throw new Error(`Resend Receiving API answered ${res.status}`);
  return (await res.json()) as ResendReceivedEmail;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);

/** Every address-like string in a list of lists (strings, or {email} objects). */
function addresses(...lists: unknown[]): string[] {
  const out: string[] = [];
  for (const list of lists) {
    for (const item of Array.isArray(list) ? list : [list]) {
      if (typeof item === "string" && item) out.push(item);
      else if (item && typeof item === "object") {
        const e = str((item as Record<string, unknown>).email);
        if (e) out.push(e);
      }
    }
  }
  return out;
}

/**
 * The recipient that identifies the business: the leads-<ingestKey>@ address,
 * looked for first among the envelope recipients this domain received for, then
 * in `to` (a forwarded email's `to` can still name the original recipient).
 */
export function pickLeadsRecipient(receivedFor: unknown, to: unknown): string | undefined {
  const all = addresses(receivedFor, to);
  return all.find((a) => /(^|<|\s)leads-[^@\s<>]+@/i.test(a)) ?? all[0];
}

/** Map a Resend received email to the pipeline's shape. Null when it has no recipient at all. */
export function toInboundLeadEmail(e: ResendReceivedEmail): InboundLeadEmail | null {
  const to = pickLeadsRecipient(e.received_for, e.to);
  if (!to) return null;

  const headers: Record<string, string> = {};
  if (e.headers && typeof e.headers === "object" && !Array.isArray(e.headers)) {
    for (const [k, v] of Object.entries(e.headers as Record<string, unknown>)) {
      if (typeof v === "string") headers[k] = v;
    }
  }
  // Message-ID is the dedup key; make sure it is present even if headers omit it.
  const mid = str(e.message_id)?.trim();
  if (mid && !Object.keys(headers).some((k) => k.toLowerCase() === "message-id")) {
    headers["Message-ID"] = mid.startsWith("<") ? mid : `<${mid}>`;
  }

  return {
    to,
    from:    str(e.from),
    subject: str(e.subject),
    text:    str(e.text),
    html:    str(e.html),
    headers,
  };
}
