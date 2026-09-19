/**
 * Which business an Email-to-Lead message is for, read from its recipient.
 *
 * Kept in its own module with no imports on purpose: processLeadEmail pulls in
 * ingestLead and therefore pg-boss, which starts at module load and would hold a
 * test process open for ever. Anything that only needs this parsing imports it
 * from here.
 */

/** "Name <leads-abc123@inbound.velolead.in>" | "leads-abc123@…" → "abc123" */
export function extractIngestKey(to: string): string | null {
  const addr = to.match(/<([^>]+)>/)?.[1] ?? to;
  const m = addr.trim().match(/^leads-([^@\s]+)@/i);
  return m?.[1] ?? null;
}
