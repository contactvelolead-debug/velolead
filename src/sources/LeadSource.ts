/**
 * The normalized shape every lead-source adapter must produce.
 * Adding IndiaMART, website forms, etc. means implementing this interface —
 * the pipeline (ingestLead, worker, messaging) never changes.
 */
export interface NormalizedLead {
  orgId: string;            // always injected by the route from the ingest key — never from the body
  sourceId?: string | null; // FK to LeadSource row; null = simulated / unknown
  providerLeadId?: string | null; // dedup key from the external system
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  rawPayload: unknown;      // stored verbatim in Lead.rawPayload — never discarded
  /**
   * True when the LEAD initiated contact (they messaged us first — Click-to-WhatsApp,
   * wa.me link, QR, walk-in). Their 24h WhatsApp session is already open, so the
   * pipeline must NOT send a first-contact template: the AI replies free-form
   * instead. Absent/false for every form-style source, which behaves as before.
   */
  originatedInbound?: boolean;
  /**
   * True when the inbound screener judged this sender NOT to be a customer
   * (a relative, vendor, wrong number, spam). The lead is still created and
   * fully visible — only the AUTOMATIC reply is withheld, so a wrong verdict
   * costs one click rather than a lost customer.
   */
  screenedOut?: boolean;
}

/**
 * Every inbound channel implements this.
 * orgId is a required parameter — callers (route handlers) resolve it from the
 * ingest key before calling parse(), keeping it out of the untrusted request body.
 */
export interface LeadSource {
  name: string;
  parse(rawBody: unknown, orgId: string): NormalizedLead;
}
