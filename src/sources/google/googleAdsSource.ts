/**
 * Google Ads Lead Form webhook normalizer.
 *
 * In Google Ads, a lead-form asset can deliver each submission to a webhook:
 *   Lead form → Lead delivery option → Webhook integration { URL, key }.
 * Google POSTs JSON shaped like:
 *   {
 *     lead_id, api_version, form_id, campaign_id, gcl_id, is_test,
 *     google_key,                       // the shared key — Google's auth mechanism
 *     user_column_data: [{ column_id, column_name, string_value }, …]
 *   }
 *
 * Store per-org config in LeadSource.config: { "googleKey": "…" }.
 * The route (src/app/api/webhooks/google/[ingestKey]) validates google_key
 * against that config, then this normalizer feeds ingestLead — same spine.
 */
import { z } from "zod";
import type { NormalizedLead } from "@/sources/LeadSource";
import { normalizePhone } from "@/core/leads/normalizePhone";

// ── Payload schema ────────────────────────────────────────────────────────────

const columnSchema = z.object({
  column_id:    z.string().optional(),
  column_name:  z.string().optional(),
  string_value: z.string().optional(),
}).passthrough();

export const googleLeadSchema = z.object({
  lead_id:          z.string(),
  user_column_data: z.array(columnSchema).default([]),
  api_version:      z.string().optional(),
  form_id:          z.union([z.string(), z.number()]).optional(),
  campaign_id:      z.union([z.string(), z.number()]).optional(),
  gcl_id:           z.string().optional(),
  google_key:       z.string().optional(),
  is_test:          z.boolean().optional(),
}).passthrough(); // keep all extra fields in rawPayload

export type GoogleRawLead = z.infer<typeof googleLeadSchema>;

// ── Normalizer ────────────────────────────────────────────────────────────────

export function normalizeGoogleLead(
  payload:  GoogleRawLead,
  orgId:    string,
  sourceId: string | null
): NormalizedLead {
  let name:  string | null = null;
  let phone: string | null = null;
  let email: string | null = null;
  const extras: string[] = [];

  for (const col of payload.user_column_data) {
    const id    = (col.column_id ?? col.column_name ?? "").toUpperCase().replace(/\s+/g, "_");
    const value = col.string_value?.trim();
    if (!value) continue;

    if (id === "FULL_NAME")         name  = value;
    else if (id === "PHONE_NUMBER") phone = value;
    else if (id === "EMAIL")        email = value;
    // Custom questions and other columns become the enquiry message
    else extras.push(`${col.column_name ?? col.column_id ?? "field"}: ${value}`);
  }

  const message = extras.join(" — ") || null;

  // google_key is the org's SHARED WEBHOOK SECRET — the only thing stopping a
  // stranger from posting fake leads to this org's Google endpoint. The route has
  // already validated it by this point, so it has no further use; spreading the
  // raw payload would persist it in Lead.rawPayload, where it would sit in every
  // database backup and in any raw-payload view. Drop it before it is stored.
  const { google_key: _webhookSecret, ...safePayload } = payload;

  return {
    orgId,
    sourceId,
    providerLeadId: payload.lead_id, // Google's stable lead ID — prevents re-ingest
    name,
    email,
    phone: normalizePhone(phone),
    rawPayload: { ...safePayload, message }, // include composed message for alert email
  };
}
