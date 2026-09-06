/**
 * Shape check for an Organization.ingestKey.
 *
 * Extracted from the widget route so the RULE and its TEST are the same code.
 * The regex previously lived inline there and the test carried a copy, so the
 * test could not fail if the real guard were weakened or removed.
 *
 * Why the guard exists: /api/widget/[ingestKey] interpolates the key into a
 * JavaScript string literal and serves the result from our own origin as
 * application/javascript, cached for an hour. A key that is not a uuid must
 * never reach that literal — otherwise a crafted URL turns the route into a way
 * to host attacker-written JavaScript on our domain.
 *
 * Checked by SHAPE, not by a database lookup: the endpoint is public and
 * cacheable, so it must not fan out a query per request, and an unknown-but-
 * well-formed key already produces a widget that simply posts to a 401.
 */

/** Organization.ingestKey is @default(uuid()) — anything else is refused. */
export const INGEST_KEY_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidIngestKey(key: string): boolean {
  return INGEST_KEY_RE.test(key);
}
