/**
 * Unit tests for the inbound-WhatsApp (Click-to-WhatsApp) lead source.
 * Pure mapping — no DB, no network. Run: npm test
 */
import { readFileSync } from "node:fs";
import { inboundContent, metaMessageText } from "../src/sources/whatsapp/inboundContent";
import { failedMetaStatuses } from "../src/core/leads/deliveryStatus";
import { pickContactIssues } from "../src/core/leads/contactIssue";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeWhatsAppInboundLead,
  parseWhatsAppReferral,
} from "../src/sources/whatsapp/whatsappInboundSource";
import { isWhatsAppInbound, whatsAppAdHeadline, isFacebookViaEmail } from "../src/core/leads/leadSource";

test("normalize: maps a first-contact message to a contactable lead", () => {
  const lead = normalizeWhatsAppInboundLead({
    orgId:             "org1",
    fromPhone:         "919876543210",
    text:              "2BHK chahiye Pune me",
    senderName:        "Rahul Sharma",
    providerMessageId: "wamid.ABC",
  });

  assert.equal(lead.orgId, "org1");
  assert.equal(lead.name, "Rahul Sharma");
  assert.equal(lead.phone, "+919876543210");
  assert.equal(lead.email, null);
  // No LeadSourceType enum value exists for WhatsApp — origin lives in rawPayload,
  // so this must stay null (adding one would need a migration).
  assert.equal(lead.sourceId, null);
  // Session already open → the pipeline must skip the first-contact template.
  assert.equal(lead.originatedInbound, true);
});

test("normalize: provider message id becomes the dedup key (prefixed)", () => {
  const withId = normalizeWhatsAppInboundLead({
    orgId: "org1", fromPhone: "919876543210", text: "hi", providerMessageId: "wamid.ABC",
  });
  assert.equal(withId.providerLeadId, "wa:wamid.ABC");

  // No id from the provider → fall back to ingestLead's 24h phone dedup.
  const noId = normalizeWhatsAppInboundLead({ orgId: "org1", fromPhone: "919876543210", text: "hi" });
  assert.equal(noId.providerLeadId, null);
});

test("normalize: rawPayload carries the enquiry where extractEnquiry reads it", () => {
  const lead = normalizeWhatsAppInboundLead({
    orgId: "org1", fromPhone: "919876543210", text: "Price kya hai?",
  });
  const raw = lead.rawPayload as Record<string, unknown>;

  // alertSalesperson.extractEnquiry() and the dashboard both read `.message`.
  assert.equal(raw.message, "Price kya hai?");
  assert.equal(raw.channel, "whatsapp");
  assert.equal(raw.inbound, true);
  // The UI helpers must classify it as WhatsApp and NOT as facebook-via-email.
  assert.equal(isWhatsAppInbound(lead.rawPayload), true);
  assert.equal(isFacebookViaEmail(lead.rawPayload), false);
});

test("normalize: a blank sender name becomes null, never an empty string", () => {
  const lead = normalizeWhatsAppInboundLead({
    orgId: "org1", fromPhone: "919876543210", text: "hi", senderName: "   ",
  });
  assert.equal(lead.name, null);
});

test("parseWhatsAppReferral: reads Meta's snake_case CTWA payload", () => {
  const r = parseWhatsAppReferral({
    source_type: "ad",
    source_id:   "1203948",
    source_url:  "https://fb.me/xyz",
    headline:    "2BHK flats in Pune",
    ctwa_clid:   "clid123",
  });

  assert.equal(r?.sourceType, "ad");
  assert.equal(r?.sourceId, "1203948");
  assert.equal(r?.headline, "2BHK flats in Pune");
  assert.equal(r?.ctwaClid, "clid123");
});

test("parseWhatsAppReferral: tolerates camelCase and junk without throwing", () => {
  assert.equal(parseWhatsAppReferral({ sourceType: "ad" })?.sourceType, "ad");
  // Nothing usable → treated as absent rather than an empty object.
  assert.equal(parseWhatsAppReferral({ unrelated: 1 }), null);
  assert.equal(parseWhatsAppReferral(null), null);
  assert.equal(parseWhatsAppReferral("nope"), null);
  assert.equal(parseWhatsAppReferral([]), null);
});

test("ad attribution survives into rawPayload and is readable by the UI", () => {
  const referral = parseWhatsAppReferral({ source_type: "ad", headline: "Diwali offer" });
  const lead = normalizeWhatsAppInboundLead({
    orgId: "org1", fromPhone: "919876543210", text: "interested", referral,
  });

  assert.equal(whatsAppAdHeadline(lead.rawPayload), "Diwali offer");
  // A lead with no attribution must not blow up the badge helper.
  const plain = normalizeWhatsAppInboundLead({ orgId: "org1", fromPhone: "9198", text: "hi" });
  assert.equal(whatsAppAdHeadline(plain.rawPayload), null);
  assert.equal(whatsAppAdHeadline(null), null);
});

// ── Non-text messages, failed deliveries, failed sends ─────────────────────

const rootSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

test("a voice note or photo becomes a stored message, never a dropped one", () => {
  assert.deepEqual(inboundContent("audio"), { text: "[voice note]", nonText: true });
  assert.deepEqual(inboundContent("voice"), { text: "[voice note]", nonText: true });
  assert.deepEqual(inboundContent("image"), { text: "[photo]", nonText: true });
  assert.deepEqual(inboundContent("image", undefined, "price?"), { text: "[photo] price?", nonText: true });
  assert.deepEqual(inboundContent("file"), { text: "[document]", nonText: true });
  assert.equal(inboundContent("some_future_type")?.nonText, true);
});

test("real words stay ordinary text, including a tapped button", () => {
  assert.deepEqual(inboundContent("text", "hello"), { text: "hello", nonText: false });
  assert.deepEqual(inboundContent("button", "Yes"), { text: "Yes", nonText: false });
  assert.deepEqual(inboundContent("quick_reply", "Yes"), { text: "Yes", nonText: false });
  assert.equal(metaMessageText({ type: "button", button: { text: "Yes" } }).text, "Yes");
  assert.equal(metaMessageText({ type: "interactive", interactive: { button_reply: { title: "No" } } }).text, "No");
  assert.equal(metaMessageText({ type: "image", image: { caption: "rate?" } }).caption, "rate?");
});

test("a reaction or system notice is not a customer speaking", () => {
  assert.equal(inboundContent("reaction"), null);
  assert.equal(inboundContent("system"), null);
});

test("[source] a non-text message never reaches the AI or the owner-command path", () => {
  const s = rootSrc("src/core/leads/handleInboundMessage.ts");
  assert.match(s, /if \(msg\.nonText\) return;/);
  assert.match(s, /if \(referral \|\| msg\.nonText\) \{/);
  assert.match(s, /skipQualify:\s+msg\.nonText/);
  assert.match(s, /reason: "non_text_message"/);
});

test("only a failed Meta status is picked up, and a bad one is skipped safely", () => {
  assert.deepEqual(
    failedMetaStatuses([
      { id: "a", status: "delivered" },
      { id: "b", status: "failed", errors: [{ code: 131026, title: "Undeliverable" }] },
      { status: "failed" },
      "junk",
    ]),
    [{ id: "b", code: 131026, reason: "Undeliverable" }],
  );
});

test("[source] both webhooks stop ignoring failed deliveries", () => {
  assert.match(rootSrc("src/app/api/replies/whatsapp/route.ts"), /recordMetaDeliveryFailures\(metadata\?\.phone_number_id, statuses\)/);
  assert.match(rootSrc("src/sources/whatsapp/gupshupInbound.ts"), /type === "message-event" && payload\?\.type === "failed"/);
  const core = rootSrc("src/core/leads/recordDeliveryFailure.ts");
  assert.match(core, /orgId, direction: "OUTBOUND"/, "a receipt can only match this org's own sent messages");
});

test("[source] a send that throws leaves a FAILED event and is still retried", () => {
  const s = rootSrc("src/core/pipeline/handleNewLead.ts");
  const start = s.indexOf("sent = await channel.send");
  const mark  = s.indexOf('reason: "send_failed"', start);
  const again = s.indexOf("throw err;", mark);
  assert.ok(start !== -1 && mark !== -1 && again !== -1);
});

test("a retry that works clears the failure badge", () => {
  const events = [
    { leadId: "l", type: "RESPONSE_SENT", meta: {} },
    { leadId: "l", type: "FAILED", meta: { reason: "send_failed" } },
  ];
  assert.equal(pickContactIssues(events).has("l"), false);
});

test("a failure after the last success still shows", () => {
  const events = [
    { leadId: "l", type: "FAILED", meta: { reason: "delivery_failed" } },
    { leadId: "l", type: "RESPONSE_SENT", meta: {} },
  ];
  assert.equal(pickContactIssues(events).get("l")?.label, "⚠ Not delivered");
});

test("a reply never hides a permanent issue like STOP or a screened-out sender", () => {
  for (const reason of ["lead_opted_out", "not_an_enquiry"]) {
    const events = [
      { leadId: "l", type: "REPLY_RECEIVED", meta: {} },
      { leadId: "l", type: "FAILED", meta: { reason } },
    ];
    assert.equal(pickContactIssues(events).has("l"), true, reason);
  }
});
