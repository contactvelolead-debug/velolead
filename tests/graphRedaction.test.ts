/**
 * Graph failures used to be thrown as `... ${await res.text()}` and logged with
 * String(err), so an upstream body reached the application log. /me/accounts is
 * requested with fields=...,access_token, so that body can carry PERMANENT page
 * tokens. A secret in a log is a secret in every backup that log reaches.
 *
 * This file used to declare its own copy of the scrubbing and assert against
 * that, so it passed no matter what the route did. It now imports the REAL
 * function the Facebook callback route calls.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { redactSecrets } from "@/lib/redactSecrets";

test("a page access token in a JSON body is redacted", () => {
  const body = '{"data":[{"id":"1","access_token":"EAAGm0PX4ZCpsBAxxxxxxxxxxxxxxxxxxxxx"}]}';
  const out = redactSecrets(body);
  assert.ok(!out.includes("EAAGm0PX4ZCpsBA"), out);
  assert.ok(out.includes("[redacted]"));
});

test("a query-style token is redacted", () => {
  const out = redactSecrets("error for access_token=EAAGm0PX4ZCpsBAyyyyyyyyyyyyyyyyyyyyy&x=1");
  assert.ok(!out.includes("EAAGm0PX4ZCpsBA"), out);
});

test("the app secret is redacted", () => {
  const out = redactSecrets('{"client_secret":"abc123def456ghi789","error":"bad"}');
  assert.ok(!out.includes("abc123def456ghi789"), out);
});

test("a bare Facebook token with no key name is still caught", () => {
  const out = redactSecrets("unexpected: EAAGm0PX4ZCpsBAzzzzzzzzzzzzzzzzzzzzz appeared");
  assert.ok(!out.includes("EAAGm0PX4ZCpsBA"), out);
});

test("the useful part of the message survives", () => {
  const out = redactSecrets('{"error":{"message":"Invalid OAuth redirect URI","type":"OAuthException"}}');
  assert.ok(out.includes("Invalid OAuth redirect URI"), out);
  assert.ok(out.includes("OAuthException"), out);
});

test("the callback route actually routes its error body through the redactor", async () => {
  // The scrub being correct is only half of it — the route has to CALL it. This
  // reads the route source and asserts the wiring, because importing the route
  // would pull in Clerk and the whole Next request context.
  const src = await import("node:fs").then((fs) =>
    fs.readFileSync(
      new URL("../src/app/api/auth/facebook/callback/route.ts", import.meta.url),
      "utf8",
    ),
  );
  assert.ok(
    /redactSecrets\(excerpt\)/.test(src),
    "describeGraphFailure must pass the upstream body through redactSecrets()",
  );
  assert.ok(
    !/\.replace\(\/\("\?\(\?:access_token/.test(src),
    "the route must not carry its own copy of the redaction regex",
  );
});
