/**
 * Graph failures used to be thrown as `... ${await res.text()}` and logged with
 * String(err), so an upstream body reached the application log. /me/accounts is
 * requested with fields=...,access_token, so that body can carry PERMANENT page
 * tokens. A secret in a log is a secret in every backup that log reaches.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

// The scrubbing under test, mirrored from the route.
function scrub(excerpt: string): string {
  return excerpt
    .replace(/("?(?:access_token|client_secret|code)"?\s*[:=]\s*"?)[^",&\s}]+/gi, "$1[redacted]")
    .replace(/\bEA[A-Za-z0-9_-]{20,}/g, "[redacted]");
}

test("a page access token in a JSON body is redacted", () => {
  const body = '{"data":[{"id":"1","access_token":"EAAGm0PX4ZCpsBAxxxxxxxxxxxxxxxxxxxxx"}]}';
  const out = scrub(body);
  assert.ok(!out.includes("EAAGm0PX4ZCpsBA"), out);
  assert.ok(out.includes("[redacted]"));
});

test("a query-style token is redacted", () => {
  const out = scrub("error for access_token=EAAGm0PX4ZCpsBAyyyyyyyyyyyyyyyyyyyyy&x=1");
  assert.ok(!out.includes("EAAGm0PX4ZCpsBA"), out);
});

test("the app secret is redacted", () => {
  const out = scrub('{"client_secret":"abc123def456ghi789","error":"bad"}');
  assert.ok(!out.includes("abc123def456ghi789"), out);
});

test("a bare Facebook token with no key name is still caught", () => {
  const out = scrub("unexpected: EAAGm0PX4ZCpsBAzzzzzzzzzzzzzzzzzzzzz appeared");
  assert.ok(!out.includes("EAAGm0PX4ZCpsBA"), out);
});

test("the useful part of the message survives", () => {
  const out = scrub('{"error":{"message":"Invalid OAuth redirect URI","type":"OAuthException"}}');
  assert.ok(out.includes("Invalid OAuth redirect URI"), out);
  assert.ok(out.includes("OAuthException"), out);
});
