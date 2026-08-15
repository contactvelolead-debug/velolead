/**
 * Parses the Meta leadgen webhook POST body into a flat list of events.
 *
 * Meta sends:
 * {
 *   object: "page",
 *   entry: [{
 *     id: PAGE_ID,
 *     changes: [{
 *       field: "leadgen",
 *       value: { leadgen_id, page_id, form_id, adgroup_id, ad_id, created_time }
 *     }]
 *   }]
 * }
 *
 * We extract only the `leadgen` changes and return them as typed objects.
 * Unknown or malformed entries are logged and skipped — never crash on bad input.
 */
import { z } from "zod";
import { logger } from "@/lib/logger";

// ── Zod schema ────────────────────────────────────────────────────────────────

const leadgenValueSchema = z.object({
  leadgen_id: z.string(),
  page_id:    z.string(),
  form_id:    z.string().optional(),
  ad_id:      z.string().optional(),
  adgroup_id: z.string().optional(),
  created_time: z.number().optional(),
});

const changeSchema = z.object({
  field: z.string(),
  value: z.unknown(),
});

const entrySchema = z.object({
  id:      z.string(),
  changes: z.array(changeSchema),
});

const webhookSchema = z.object({
  object: z.string(),
  entry:  z.array(entrySchema),
});

// ── Output type ───────────────────────────────────────────────────────────────

export interface MetaLeadgenEvent {
  leadgenId: string;
  pageId:    string;
  formId?:   string;
  adId?:     string;
}

// ── Parser ────────────────────────────────────────────────────────────────────

export function parseWebhook(payload: unknown): MetaLeadgenEvent[] {
  const parsed = webhookSchema.safeParse(payload);
  if (!parsed.success) {
    logger.warn({ errors: parsed.error.flatten() }, "parseWebhook: invalid webhook shape");
    return [];
  }

  const events: MetaLeadgenEvent[] = [];

  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== "leadgen") continue;

      const val = leadgenValueSchema.safeParse(change.value);
      if (!val.success) {
        logger.warn({ change, errors: val.error.flatten() }, "parseWebhook: skipping malformed leadgen value");
        continue;
      }

      events.push({
        leadgenId: val.data.leadgen_id,
        pageId:    val.data.page_id,
        formId:    val.data.form_id,
        adId:      val.data.ad_id,
      });
    }
  }

  return events;
}
