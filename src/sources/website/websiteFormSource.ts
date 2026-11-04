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

const emailFormat = z.string().email();

/**
 * The widget sends "" for its optional Email box, and strict validation refused
 * the whole submission: a visitor who gave a good phone number got an error and
 * no lead was saved. A blank or mistyped email is now just a missing email. The
 * original text stays in rawPayload.
 */
function cleanEmail(raw: string | undefined): string | null {
  const email = raw?.trim();
  return email && emailFormat.safeParse(email).success ? email : null;
}

const schema = z
  .object({
    name:           z.string().optional(),
    phone:          z.string().optional(),
    email:          z.string().optional(),
    message:        z.string().optional(),  // enquiry text — stored in rawPayload
    providerLeadId: z.string().optional(),  // allow callers to supply a stable ID for dedup
  })
  // A submission with NEITHER a phone nor an email is not a lead — there is no
  // way to respond to it, which is the entire product. Accepting it created a
  // row that immediately logged FAILED (no_phone_manual_email) and sat in the
  // dashboard as noise.
  //
  // This is not theoretical: a Gupshup callback URL pointed at this endpoint by
  // mistake, and EVERY delivery receipt (sent / read / enqueued / failed) landed
  // as a contactless lead — including the customer's real WhatsApp message,
  // which was swallowed here instead of being answered. Rejecting outright gives
  // whoever wired it up a 422 that says what is wrong, instead of silent junk.
  .refine((d) => Boolean(d.phone?.trim()) || cleanEmail(d.email) !== null, {
    message: "Provide at least a phone number or an email address — a lead with neither cannot be contacted.",
    path:    ["phone"],
  });

export const websiteFormSource: LeadSource = {
  name: "website_form",

  parse(rawBody: unknown, orgId: string): NormalizedLead {
    const d = schema.parse(rawBody);
    return {
      orgId,
      sourceId:       null,  // injected by the route once it resolves the LeadSource row
      providerLeadId: d.providerLeadId ?? null,
      name:           d.name?.trim() || null,
      email:          cleanEmail(d.email),
      phone:          normalizePhone(d.phone),
      rawPayload:     rawBody,
    };
  },
};
