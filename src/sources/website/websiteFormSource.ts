/**
 * Website form lead source.
 *
 * Parses the JSON body POSTed by the embeddable JS snippet.
 * Identical schema to simulatedSource — the key difference is the LeadSourceType
 * (WEBSITE_FORM) written to the LeadSource row, which identifies the origin for
 * analytics and lets the owner see "from your website" in the dashboard.
 *
 * Snippet usage (see /api/widget/:key for the self-contained JS):
 *   <script src="https://velolead.app/api/widget/YOUR_INGEST_KEY"></script>
 *   <div data-velolead-form></div>
 */
import { z } from "zod";
import type { LeadSource, NormalizedLead } from "../LeadSource";
import { normalizePhone } from "@/core/leads/normalizePhone";

const schema = z.object({
  name:           z.string().min(1).optional(),
  phone:          z.string().optional(),
  email:          z.string().email().optional(),
  message:        z.string().optional(),  // enquiry text — stored in rawPayload
  providerLeadId: z.string().optional(),  // allow callers to supply a stable ID for dedup
});

export const websiteFormSource: LeadSource = {
  name: "website_form",

  parse(rawBody: unknown, orgId: string): NormalizedLead {
    const d = schema.parse(rawBody);
    return {
      orgId,
      sourceId:       null,  // injected by the route once it resolves the LeadSource row
      providerLeadId: d.providerLeadId ?? null,
      name:           d.name  ?? null,
      email:          d.email ?? null,
      phone:          normalizePhone(d.phone),
      rawPayload:     rawBody,
    };
  },
};
