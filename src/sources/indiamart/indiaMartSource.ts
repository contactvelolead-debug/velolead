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

const imLeadSchema = z.object({
  UNIQUE_QUERY_ID:   z.string(),
  QUERY_FROM_DATE:   z.string().optional(),
  FULLNAME:          z.string().optional(),
  MOBILE:            z.string().optional(),
  PHONE:             z.string().optional(),
  EMAIL:             z.string().optional(),
  SUBJECT:           z.string().optional(),
  MESSAGE_ORIGINAL:  z.string().optional(),
  COMPANY_NAME:      z.string().optional(),
  CITY:              z.string().optional(),
  STATE:             z.string().optional(),
  COUNTRY_ISO:       z.string().optional(),
}).passthrough(); // keep all extra fields in rawPayload

const imResponseSchema = z.object({
  CODE:    z.union([z.string(), z.number()]),
  MESSAGE: z.string(),
  RESPONSE: z.object({
    STATUS:       z.union([z.string(), z.number()]),
    TOTALRECORDS: z.union([z.string(), z.number()]),
    DATA:         z.array(imLeadSchema).optional().default([]),
  }),
});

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
  if (!res.ok) throw new Error(`IndiaMART API HTTP ${res.status}`);

  const raw = await res.json() as unknown;
  const parsed = imResponseSchema.safeParse(raw);
  if (!parsed.success) {
    logger.warn({ errors: parsed.error.flatten() }, "IndiaMART: unexpected response shape");
    return [];
  }

  const code = String(parsed.data.CODE);
  if (code !== "200") {
    throw new Error(`IndiaMART API error code ${code}: ${parsed.data.MESSAGE}`);
  }

  return parsed.data.RESPONSE.DATA;
}

// ── Normalizer ────────────────────────────────────────────────────────────────

export function normalizeImLead(
  raw:      ImRawLead,
  orgId:    string,
  sourceId: string
): NormalizedLead {
  // Compose a human-readable enquiry message
  const parts = [raw.SUBJECT, raw.MESSAGE_ORIGINAL, raw.COMPANY_NAME, raw.CITY]
    .filter(Boolean);
  const message = parts.join(" — ") || null;

  return {
    orgId,
    sourceId,
    providerLeadId: raw.UNIQUE_QUERY_ID, // stable ID — prevents re-ingesting same lead
    name:           raw.FULLNAME?.trim() || null,
    email:          raw.EMAIL?.trim()    || null,
    phone:          normalizePhone(raw.MOBILE || raw.PHONE),
    rawPayload:     { ...raw, message }, // include composed message for alert email
  };
}
