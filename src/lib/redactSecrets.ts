/**
 * Strip anything token-shaped out of a string before it can reach a log.
 *
 * Extracted from the Facebook OAuth callback so the RULE and its TEST are the
 * same code. It previously lived inline in that route and the test carried a
 * copy — so a change to one silently diverged from the other, and the test kept
 * passing while the real redaction was broken.
 *
 * Why it matters: /me/accounts is requested with `fields=...,access_token`, so a
 * partial or error body from Graph can carry PERMANENT page tokens, and the
 * callback's catch logs String(err). A secret in a log is a secret in every
 * backup and every log shipper that log reaches.
 */

/** Replace access tokens, client secrets and OAuth codes with [redacted]. */
export function redactSecrets(excerpt: string): string {
  return excerpt
    // "access_token":"EAA..."  /  access_token=EAA...  /  client_secret / code
    .replace(/("?(?:access_token|client_secret|code)"?\s*[:=]\s*"?)[^",&\s}]+/gi, "$1[redacted]")
    // Any bare Facebook-looking token that slipped through under another key.
    .replace(/\bEA[A-Za-z0-9_-]{20,}/g, "[redacted]");
}
