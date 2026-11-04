/**
 * IndiaMART Lead Manager API normalizer.
 *
 * API endpoint: GET https://mapi.indiamart.com/wservce/crm/crmListing/v2/
 *   ?glusr_crm_key=YOUR_KEY
 *   &start_time=22-Mar-2024+00:00:00
 *   &end_time=22-Mar-2024+23:59:59
 *
 * Store per-org config in LeadSource.config:
 *   { "apiKey": "GLXXXXXXXX", "lastPolledAt": "2024-01-20T10:30:00.000Z" }
 *
 * The worker polls every 30 minutes via pg-boss schedule.
 */
import { z } from "zod";
import type { NormalizedLead } from "@/sources/LeadSource";
import { normalizePhone } from "@/core/leads/normalizePhone";
import { logger } from "@/lib/logger";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";

// ── API response schema ───────────────────────────────────────────────────────

// IndiaMART's docs name SENDER_NAME, SENDER_MOBILE, SENDER_EMAIL and QUERY_MESSAGE,
// but their full field table and success sample are images. The older names this
// file first expected stay accepted until a real response settles it.
const imField = z.union([z.string(), z.number()]).nullish()
  .transform((v) => (v === null || v === undefined ? undefined : String(v)));

const imLeadSchema = z.object({
  UNIQUE_QUERY_ID:    z.union([z.string(), z.number()]).transform(String),
  SENDER_NAME:        imField,
  SENDER_MOBILE:      imField,
  SENDER_PHONE:       imField,
  SENDER_EMAIL:       imField,
  SENDER_COMPANY:     imField,
  SENDER_CITY:        imField,
  QUERY_MESSAGE:      imField,
  QUERY_PRODUCT_NAME: imField,
  FULLNAME:           imField,
  MOBILE:             imField,
  PHONE:              imField,
  EMAIL:              imField,
  SUBJECT:            imField,
  MESSAGE_ORIGINAL:   imField,
  COMPANY_NAME:       imField,
  CITY:               imField,
}).passthrough(); // keep all extra fields in rawPayload

const imResponseSchema = z.object({
  CODE:     z.union([z.string(), z.number()]),
  MESSAGE:  z.string().nullish(),
  RESPONSE: z.unknown(),
});

// IndiaMART sends this name when the buyer gave none. It is not a person's name.
const IM_DEFAULT_NAME = "indiamart buyer";

/** The Pull API key is wrong or expired. Retrying cannot help; the owner must act. */
export class ImKeyRejectedError extends Error {}

const IM_MAX_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // IndiaMART rejects anything longer

/**
 * The window to ask for. After a long outage the gap can pass IndiaMART's 7-day
 * limit, and a request for all of it would be refused on every poll for ever. Ask
 * for the oldest 7 days; the cursor stops at `to`, so the next poll continues.
 */
export function imPollWindow(from: Date, now: Date): { from: Date; to: Date } {
  const to = new Date(Math.min(now.getTime(), from.getTime() + IM_MAX_WINDOW_MS));
  return { from, to };
}

export type ImRawLead = z.infer<typeof imLeadSchema>;

// ── Date formatting ───────────────────────────────────────────────────────────

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

// India has no DST, so a fixed offset is exact — the same constant the rest of the
// codebase uses for IST.
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * Format an instant as IndiaMART expects it: IST wall-clock, `DD-Mon-YYYY HH:MM:SS`.
 *
 * This used to read the LOCAL clock (getDate, getHours, …). On the server that is
 * UTC, so a poll window meaning "up to 18:00 UTC" was rendered "18:00" and
 * IndiaMART read it back as 18:00 IST — 12:30 UTC. Every poll therefore asked for
 * a window ending five and a half hours EARLIER than intended, and every lead that
 * arrived inside that gap was never fetched. It looked like IndiaMART sending
 * fewer leads, not like a bug.
 *
 * Shift into IST, then read with the UTC getters, so the output does not depend on
 * where the server happens to run.
 */
export function toImDate(d: Date): string {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const dd  = ist.getUTCDate().toString().padStart(2, "0");
  const mon = MONTHS[ist.getUTCMonth()];
  const yy  = ist.getUTCFullYear();
  const hh  = ist.getUTCHours().toString().padStart(2, "0");
  const mm  = ist.getUTCMinutes().toString().padStart(2, "0");
  const ss  = ist.getUTCSeconds().toString().padStart(2, "0");
  return `${dd}-${mon}-${yy} ${hh}:${mm}:${ss}`;
}

// ── Fetch from IndiaMART API ──────────────────────────────────────────────────

export async function fetchIndiaMartLeads(
  apiKey:    string,
  from:      Date,
  to:        Date
): Promise<ImRawLead[]> {
  const url = new URL("https://mapi.indiamart.com/wservce/crm/crmListing/v2/");
  url.searchParams.set("glusr_crm_key", apiKey);
  url.searchParams.set("start_time",   toImDate(from));
  url.searchParams.set("end_time",     toImDate(to));

  const res = await fetchWithTimeout(url.toString());
  if (res.status === 204) return [];

  const raw = await res.json().catch(() => null) as unknown;
  const parsed = imResponseSchema.safeParse(raw);

  // Every path below that cannot prove "no leads" must THROW. Returning [] here
  // moved the poll cursor forward, so leads in that window were never asked for again.
  if (!parsed.success) {
    throw new Error(`IndiaMART API: unexpected response shape (HTTP ${res.status})`);
  }

  const code = String(parsed.data.CODE);
  if (code === "204") return []; // documented as "no leads in the given time duration"
  if (code === "401") {
    throw new ImKeyRejectedError(`IndiaMART API key rejected: ${parsed.data.MESSAGE}`);
  }
  if (code !== "200") {
    throw new Error(`IndiaMART API error code ${code}: ${parsed.data.MESSAGE}`);
  }

  const body = parsed.data.RESPONSE;
  const rows = Array.isArray(body) ? body : (body as { DATA?: unknown } | null)?.DATA ?? null;
  const leads = z.array(imLeadSchema).safeParse(rows);
  if (!leads.success) {
    logger.warn({ errors: leads.error.flatten() }, "IndiaMART: unexpected lead shape");
    throw new Error("IndiaMART API: unexpected lead shape");
  }
  return leads.data;
}

// ── Normalizer ────────────────────────────────────────────────────────────────

export function normalizeImLead(
  raw:      ImRawLead,
  orgId:    string,
  sourceId: string
): NormalizedLead {
  // Compose a human-readable enquiry message
  const parts = [
    raw.SUBJECT,
    raw.QUERY_PRODUCT_NAME,
    raw.QUERY_MESSAGE || raw.MESSAGE_ORIGINAL,
    raw.SENDER_COMPANY || raw.COMPANY_NAME,
    raw.SENDER_CITY || raw.CITY,
  ].filter(Boolean);
  const message = parts.join(" — ") || null;

  const name = (raw.SENDER_NAME || raw.FULLNAME)?.trim() || null;

  return {
    orgId,
    sourceId,
    providerLeadId: raw.UNIQUE_QUERY_ID, // stable ID — prevents re-ingesting same lead
    name:           name?.toLowerCase() === IM_DEFAULT_NAME ? null : name,
    email:          (raw.SENDER_EMAIL || raw.EMAIL)?.trim() || null,
    phone:          normalizePhone(raw.SENDER_MOBILE || raw.MOBILE || raw.SENDER_PHONE || raw.PHONE),
    rawPayload:     { ...raw, message }, // include composed message for alert email
  };
}
