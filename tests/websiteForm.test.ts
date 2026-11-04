/**
 * A website-form submission with no way to contact the person is not a lead.
 * Regression guard for the Gupshup-callback-pointed-at-the-wrong-URL incident,
 * where every delivery receipt became a contactless row and the customer's real
 * WhatsApp message was swallowed as one of them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { websiteFormSource } from "../src/sources/website/websiteFormSource";

const ORG = "org_test";

test("websiteForm: accepts a submission with a phone", () => {
  const lead = websiteFormSource.parse({ name: "Rahul", phone: "9876543210" }, ORG);
  assert.equal(lead.orgId, ORG);
  assert.equal(lead.name, "Rahul");
  assert.ok(lead.phone, "phone should be normalised, not dropped");
});

test("websiteForm: accepts a submission with only an email", () => {
  const lead = websiteFormSource.parse({ email: "rahul@example.com" }, ORG);
  assert.equal(lead.email, "rahul@example.com");
  assert.equal(lead.phone, null);
});

test("websiteForm: the widget's exact payload with blank email and message saves the lead", () => {
  const body = { name: "Rahul", phone: "9876543210", email: "", message: "" };
  const lead = websiteFormSource.parse(body, ORG);
  assert.equal(lead.phone, "+919876543210");
  assert.equal(lead.email, null);
  assert.equal(lead.name, "Rahul");
});

test("websiteForm: a mistyped email never costs a lead with a phone", () => {
  const body = { name: "Rahul", phone: "9876543210", email: "rahul@gmail" };
  const lead = websiteFormSource.parse(body, ORG);
  assert.equal(lead.phone, "+919876543210");
  assert.equal(lead.email, null);
  assert.deepEqual(lead.rawPayload, body); // what they typed is still on record
});

test("websiteForm: a blank name is a missing name, not a rejected lead", () => {
  const lead = websiteFormSource.parse({ name: "  ", phone: "9876543210" }, ORG);
  assert.equal(lead.name, null);
  assert.equal(lead.phone, "+919876543210");
});

test("websiteForm: a valid email is trimmed and kept", () => {
  const lead = websiteFormSource.parse({ email: " rahul@example.com " }, ORG);
  assert.equal(lead.email, "rahul@example.com");
});

test("websiteForm: a mistyped email with no phone is still rejected, nobody can be contacted", () => {
  assert.throws(() => websiteFormSource.parse({ name: "Rahul", email: "rahul@gmail" }, ORG));
  assert.throws(() => websiteFormSource.parse({ name: "Rahul", phone: "", email: "" }, ORG));
});

test("websiteForm: rejects a submission with neither phone nor email", () => {
  assert.throws(() => websiteFormSource.parse({ name: "Rahul" }, ORG));
});

test("websiteForm: rejects blank-string contact details", () => {
  assert.throws(() => websiteFormSource.parse({ name: "Rahul", phone: "   ", email: undefined }, ORG));
});

test("websiteForm: rejects a Gupshup delivery receipt posted to the wrong URL", () => {
  const receipt = {
    app: "VELOLEAD",
    type: "message-event",
    payload: { id: "abc", type: "sent", payload: { ts: 1 } },
  };
  assert.throws(() => websiteFormSource.parse(receipt, ORG));
});

test("websiteForm: rejects a Gupshup inbound message posted to the wrong URL", () => {
  const inbound = {
    app: "VELOLEAD",
    type: "message",
    payload: { id: "wamid.x", type: "text", sender: { phone: "918240854370" }, payload: { text: "hi" } },
  };
  // The sender's phone is nested under payload.sender — this endpoint never reads
  // it, which is exactly why the message was lost. It must be refused, not stored.
  assert.throws(() => websiteFormSource.parse(inbound, ORG));
});
