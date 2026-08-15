/**
 * Unit tests for the inbound-email provider adapter.
 * Pure function — no DB, no env, no network. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeInboundEmail } from "./normalizeInboundEmail";

test("canonical shape passes through unchanged", () => {
  const out = normalizeInboundEmail({
    to:      "leads-abc123@inbound.velolead.in",
    from:    "owner@business.in",
    subject: "New lead",
    text:    "Name: Amit\nPhone: +91 98765 43210",
    html:    "<p>Name: Amit</p>",
    headers: { "message-id": "<m1@x>" },
  });

  assert.equal(out.to, "leads-abc123@inbound.velolead.in");
  assert.equal(out.from, "owner@business.in");
  assert.equal(out.subject, "New lead");
  assert.equal(out.text, "Name: Amit\nPhone: +91 98765 43210");
  assert.equal(out.headers?.["message-id"], "<m1@x>");
});

test("Resend / standard shape: `to` array + headers object", () => {
  const out = normalizeInboundEmail({
    from:    "Facebook <notification@facebookmail.com>",
    to:      ["leads-key9@inbound.velolead.in"],
    subject: "You have a new lead",
    text:    "Full name: Priya\nPhone number: 9876501234",
    html:    "<div>lead</div>",
    headers: { "message-id": "<fb-99@facebookmail.com>" },
  });

  assert.equal(out.to, "leads-key9@inbound.velolead.in");
  assert.equal(out.from, "Facebook <notification@facebookmail.com>");
  assert.equal(out.text, "Full name: Priya\nPhone number: 9876501234");
  assert.equal(out.headers?.["message-id"], "<fb-99@facebookmail.com>");
});

test("Resend wrapped event { type: 'email.received', data: {...} }", () => {
  const out = normalizeInboundEmail({
    type: "email.received",
    data: {
      from:    "alerts@99acres.com",
      to:      ["leads-zz@inbound.velolead.in"],
      subject: "New response",
      text:    "Buyer: Ravi\nMobile: 9000011111",
    },
  });

  assert.equal(out.to, "leads-zz@inbound.velolead.in");
  assert.equal(out.from, "alerts@99acres.com");
  assert.equal(out.subject, "New response");
  assert.equal(out.text, "Buyer: Ravi\nMobile: 9000011111");
});

test("Postmark shape: PascalCase + Headers array + ToFull/FromFull", () => {
  const out = normalizeInboundEmail({
    FromFull: { Email: "notification@facebookmail.com", Name: "Facebook" },
    From:     "notification@facebookmail.com",
    ToFull:   [{ Email: "leads-pm1@inbound.velolead.in", Name: "" }],
    To:       "leads-pm1@inbound.velolead.in",
    Subject:  "You have a new lead",
    TextBody: "Full name: Kabir\nPhone number: 9123456780",
    HtmlBody: "<p>lead</p>",
    MessageID: "pm-abc-123",
    Headers:  [{ Name: "X-Spam", Value: "no" }],
  });

  assert.equal(out.to, "leads-pm1@inbound.velolead.in");
  assert.equal(out.from, "notification@facebookmail.com");
  assert.equal(out.subject, "You have a new lead");
  assert.equal(out.text, "Full name: Kabir\nPhone number: 9123456780");
  assert.equal(out.html, "<p>lead</p>");
  // MessageID surfaced as a header (angle-bracket wrapped) for dedup.
  assert.equal(out.headers?.["Message-ID"], "<pm-abc-123>");
  assert.equal(out.headers?.["X-Spam"], "no");
});

test("Postmark with ToFull but no flat To still resolves recipient", () => {
  const out = normalizeInboundEmail({
    FromFull: { Email: "x@y.com" },
    ToFull:   [{ Email: "leads-only-full@inbound.velolead.in" }],
    Subject:  "s",
    TextBody: "t",
  });
  assert.equal(out.to, "leads-only-full@inbound.velolead.in");
  assert.equal(out.from, "x@y.com");
});

test("garbage input never throws, returns empty object", () => {
  assert.deepEqual(normalizeInboundEmail(null), {});
  assert.deepEqual(normalizeInboundEmail("nope"), {});
  assert.deepEqual(normalizeInboundEmail(42), {});
  // An object with no recognisable fields → empty canonical fields.
  const out = normalizeInboundEmail({ foo: "bar" });
  assert.equal(out.to, undefined);
  assert.equal(out.from, undefined);
});
