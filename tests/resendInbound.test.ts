/**
 * Email-to-Lead through Resend Inbound — the path forwarded Facebook and portal
 * lead emails take.
 *
 * Resend's webhook carries only an email id, so the route verifies the Svix
 * signature, fetches the body, and hands it to the same pipeline as every other
 * inbound-email provider. These tests pin the three things that decide whether a
 * forwarded lead arrives: the signature check, which recipient names the
 * business, and that nothing is lost on a transient failure.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "crypto";
import { readFileSync } from "node:fs";
import { verifySvixSignature, SVIX_TOLERANCE_SECONDS } from "@/lib/svixVerify";
import { pickLeadsRecipient, toInboundLeadEmail } from "@/sources/email/resendInbound";
// From the pure module: processLeadEmail loads pg-boss, which would keep this process alive.
import { extractIngestKey } from "@/sources/email/ingestKeyAddress";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const KEY    = Buffer.from("velolead-test-signing-key-32byte");
const SECRET = `whsec_${KEY.toString("base64")}`;
const sign = (id: string, ts: string, body: string, key = KEY) =>
  `v1,${createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64")}`;

test("a correctly signed Svix delivery verifies; anything altered does not", () => {
  const now  = 1_760_000_000;
  const ts   = String(now);
  const body = '{"type":"email.received","data":{"email_id":"abc"}}';
  const good = sign("msg_1", ts, body);

  assert.equal(verifySvixSignature({ secret: SECRET, id: "msg_1", timestamp: ts, signature: good, body, nowSeconds: now }), true);
  assert.equal(verifySvixSignature({ secret: SECRET, id: "msg_1", timestamp: ts, signature: good, body: body + " ", nowSeconds: now }), false, "a changed body fails");
  assert.equal(verifySvixSignature({ secret: SECRET, id: "msg_2", timestamp: ts, signature: good, body, nowSeconds: now }), false, "a different id fails");
  assert.equal(
    verifySvixSignature({ secret: `whsec_${Buffer.from("another-key-entirely-32-bytes!!").toString("base64")}`, id: "msg_1", timestamp: ts, signature: good, body, nowSeconds: now }),
    false, "another secret fails",
  );
  assert.equal(
    verifySvixSignature({ secret: SECRET, id: "msg_1", timestamp: ts, signature: good, body, nowSeconds: now + SVIX_TOLERANCE_SECONDS + 1 }),
    false, "an old delivery cannot be replayed",
  );
  assert.equal(verifySvixSignature({ secret: "", id: "msg_1", timestamp: ts, signature: good, body, nowSeconds: now }), false, "no secret, no entry");
  assert.equal(verifySvixSignature({ secret: SECRET, id: "msg_1", timestamp: ts, signature: null, body, nowSeconds: now }), false);
});

test("any one valid signature in a rotated-secret list is accepted", () => {
  const now = 1_760_000_000, ts = String(now), body = "{}";
  const header = `v1,bm90LWEtcmVhbC1zaWduYXR1cmU= ${sign("msg_1", ts, body)}`;
  assert.equal(verifySvixSignature({ secret: SECRET, id: "msg_1", timestamp: ts, signature: header, body, nowSeconds: now }), true);
});

test("the leads-<ingestKey> address is found wherever Resend puts it", () => {
  assert.equal(
    pickLeadsRecipient(["leads-key123@abc.resend.app"], ["owner@gmail.com"]),
    "leads-key123@abc.resend.app",
    "envelope recipients first",
  );
  assert.equal(
    pickLeadsRecipient(undefined, ["someone@else.com", "Velolead <leads-key123@abc.resend.app>"]),
    "Velolead <leads-key123@abc.resend.app>",
  );
  assert.equal(extractIngestKey("Velolead <leads-key123@abc.resend.app>"), "key123");
  assert.equal(pickLeadsRecipient([], []), undefined);
});

test("a Resend received email maps to the pipeline shape, with a Message-ID for dedup", () => {
  const mapped = toInboundLeadEmail({
    to:           ["owner@gmail.com"],
    received_for: ["leads-key123@abc.resend.app"],
    from:         "Owner <owner@gmail.com>",
    subject:      "Fwd: You have a new lead",
    text:         "Name: Rahul\nPhone: 9876543210",
    html:         "<p>Name: Rahul</p>",
    headers:      { "X-Forwarded-For": "owner@gmail.com", junk: 42 },
    message_id:   "abc@mail.gmail.com",
  });
  assert.ok(mapped);
  assert.equal(mapped.to, "leads-key123@abc.resend.app");
  assert.equal(mapped.subject, "Fwd: You have a new lead");
  assert.equal(mapped.text, "Name: Rahul\nPhone: 9876543210");
  assert.equal(mapped.headers?.["Message-ID"], "<abc@mail.gmail.com>");
  assert.equal("junk" in (mapped.headers ?? {}), false, "non-string headers are dropped");

  assert.equal(toInboundLeadEmail({ subject: "no recipient" }), null);
  assert.equal(toInboundLeadEmail({ to: ["leads-k@x.resend.app"], text: null })?.text, undefined, "a null text is not a string");
});

test("the Resend route checks the signature first and never drops a lead on a fetch failure", () => {
  const r = src("../src/app/api/webhooks/resend-inbound/route.ts");
  const verify = r.indexOf("verifySvixSignature(");
  const parse  = r.indexOf("JSON.parse(raw)");
  const fetch  = r.indexOf("fetchResendReceivedEmail(");
  assert.ok(verify > 0 && verify < parse && parse < fetch, "signature → parse → fetch, in that order");
  assert.match(r, /status: 503/, "a failed fetch asks Resend to redeliver");
  assert.match(r, /return processLeadEmail\(req, email\);/, "ends in the shared pipeline");
});

test("both inbound-email routes share one pipeline, including the no-drop guard", () => {
  assert.match(src("../src/app/api/webhooks/lead-email/route.ts"), /return processLeadEmail\(req, parsed\.data\);/);
  const p = src("../src/sources/email/processLeadEmail.ts");
  assert.match(p, /facebook_link_only/, "a link-only Facebook lead is kept and flagged, not dropped");
  assert.match(p, /status: 503/, "an infrastructure fault asks the provider to redeliver");
});
