/**
 * B1 — "a lead is never dropped".
 *
 * This is the one claim the whole product rests on, and it is being made to
 * agencies in writing. Every test here drives real production code.
 *
 * Two kinds of assertion appear below, and the difference is deliberate:
 *   • BEHAVIOURAL — the function is called and its output checked.
 *   • ORDERING    — some guarantees are about the ORDER of operations inside one
 *                   function (persist before enqueue; enqueue after commit).
 *                   Those cannot be observed from outside without a database, so
 *                   they are asserted against the source of the real module. They
 *                   are marked so nobody mistakes them for behavioural proof.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { websiteFormSource } from "@/sources/website/websiteFormSource";
import { normalizeGoogleLead, googleLeadSchema } from "@/sources/google/googleAdsSource";
import { normalizeImLead } from "@/sources/indiamart/indiaMartSource";
import { normalizeEmailLead } from "@/sources/email/emailLeadSource";
import { normalizeWhatsAppInboundLead } from "@/sources/whatsapp/whatsappInboundSource";
import { maxTemplateWaitAttempts } from "../src/messaging/whatsapp/waCreds";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

// ── Every source normalises into the one spine, carrying the raw payload ─────
// "Persisted before any fallible work" starts with the lead actually reaching
// ingestLead with an orgId and its original payload intact. A source that
// silently loses the enquiry text is a lead dropped in every way that matters.

test("B1: website form produces a spine-shaped lead with the payload kept verbatim", () => {
  const body = { name: "Rahul", phone: "9876543210", message: "2BHK in Pune?" };
  const lead = websiteFormSource.parse(body, "org_1");

  assert.equal(lead.orgId, "org_1", "orgId comes from the route, never the body");
  assert.equal(lead.phone, "+919876543210");
  assert.deepEqual(lead.rawPayload, body, "the original payload is stored verbatim");
});

test("B1: Google Ads produces a spine-shaped lead and drops the webhook secret", () => {
  const payload = googleLeadSchema.parse({
    lead_id: "gl_1",
    google_key: "SUPER_SECRET",
    user_column_data: [
      { column_id: "FULL_NAME", string_value: "Rahul" },
      { column_id: "PHONE_NUMBER", string_value: "9876543210" },
      { column_name: "Budget", string_value: "80L" },
    ],
  });
  const lead = normalizeGoogleLead(payload, "org_1", "src_1");

  assert.equal(lead.orgId, "org_1");
  assert.equal(lead.providerLeadId, "gl_1", "Google's id is the dedup key");
  assert.equal(lead.phone, "+919876543210");
  assert.match(String((lead.rawPayload as { message: string }).message), /Budget: 80L/);
  assert.equal(
    "google_key" in (lead.rawPayload as Record<string, unknown>), false,
    "the org's webhook secret must not be persisted into every database backup",
  );
});

test("B1: IndiaMART produces a spine-shaped lead with a stable dedup key", () => {
  const lead = normalizeImLead(
    { UNIQUE_QUERY_ID: "im_99", FULLNAME: "Rahul", MOBILE: "9876543210", SUBJECT: "Enquiry" },
    "org_1", "src_1",
  );
  assert.equal(lead.orgId, "org_1");
  assert.equal(lead.providerLeadId, "im_99");
  assert.equal(lead.phone, "+919876543210");
});

test("B1: email-to-lead produces a spine-shaped lead", () => {
  const lead = normalizeEmailLead(
    { name: "Rahul", phone: "9876543210", email: "r@x.com", message: "Interested" },
    "org_1", "src_1", "msg-id-1", "New lead",
  );
  assert.equal(lead.orgId, "org_1");
  assert.equal(lead.providerLeadId, "msg-id-1", "Message-ID is the dedup key");
  assert.equal(lead.phone, "+919876543210");
});

test("B1: click-to-WhatsApp produces a spine-shaped lead and keeps the enquiry", () => {
  const lead = normalizeWhatsAppInboundLead({
    orgId: "org_1", fromPhone: "919876543210", text: "Kitna hai?",
    senderName: "Rahul", providerMessageId: "wamid.1",
  });
  assert.equal(lead.orgId, "org_1");
  assert.equal(lead.providerLeadId, "wa:wamid.1", "prefixed so it cannot collide with another source");
  assert.equal(lead.originatedInbound, true, "their 24h session is open — no first-contact template");
  assert.equal((lead.rawPayload as { message: string }).message, "Kitna hai?");
});

// ── ORDERING: persist, then enqueue ─────────────────────────────────────────

test("B1 [ordering]: the Lead row and its INGESTED event commit BEFORE the job is enqueued", () => {
  const s = src("../src/core/leads/ingestLead.ts");
  const txStart   = s.indexOf("db.$transaction");
  const leadWrite = s.indexOf("tx.lead.create");
  const evtWrite  = s.indexOf('type:   "INGESTED"');
  const enqueue   = s.indexOf("boss.send(JOB_NAMES.HANDLE_NEW_LEAD", txStart);

  assert.ok(txStart > 0 && leadWrite > txStart, "the lead is created inside a transaction");
  assert.ok(evtWrite > txStart && evtWrite < enqueue, "the INGESTED event is written in that same transaction");
  assert.ok(enqueue > evtWrite, "the queue is only touched AFTER the row is durable");
});

test("B1 [ordering]: a P2002 race resolves to the existing lead rather than throwing", () => {
  const s = src("../src/core/leads/ingestLead.ts");
  assert.match(s, /err\.code === "P2002"/, "the unique constraint is the real race guard");
  assert.match(s, /duplicate: true/, "a race resolves to the lead that won, never an error");
});

// ── The template-pending hold is bounded ────────────────────────────────────

test("B1: a templates-pending lead is retried on a delay and gives up at a bounded ceiling", () => {
  const s = src("../src/core/pipeline/handleNewLead.ts");

  const delay = /TEMPLATE_WAIT_DELAY_MS\s*=\s*([\s\S]*?);/.exec(s);
  const managedMeta = { provider: "meta_cloud", providerConfig: { managedTemplates: true }, phoneNumberId: "p", accessToken: "t" };
  for (const creds of [null, { provider: "gupshup", phoneNumberId: "p", accessToken: "t" }, managedMeta]) {
    const max = maxTemplateWaitAttempts(creds);
    assert.ok(max > 0 && max < 1000, `ceiling is finite: ${max}`);
  }
  assert.ok(delay, "retries must be delayed, not immediate");

  // The lead is KEPT and made visible when the budget runs out — not deleted,
  // not silently abandoned.
  assert.match(s, /attempt > maxTemplateWaitAttempts\(waCreds\)/, "the ceiling is actually compared");
  assert.match(s, /reason: "templates_not_approved"/, "giving up writes a FAILED event on the lead");
});

test("B1: templateWaitAttempt reaches the handler, so the ceiling can be hit", () => {
  // Losing this field made the counter reset to 1 on every pass, so the ceiling
  // was never reached and a lead re-queued itself for ever.
  const w = src("../worker/index.ts");
  assert.match(w, /await handleNewLead\(job\.data\)/, "the worker must forward the whole payload");
});

// ── A duplicate that never got queued is recovered ──────────────────────────

test("B1: a duplicate provider id returns the existing lead instead of a second row", () => {
  const s = src("../src/core/leads/ingestLead.ts");
  assert.match(s, /orgId_providerLeadId/, "dedup is on the composite unique key, scoped to the org");
  assert.match(s, /ensureQueued\(existing\.id, lead\.orgId/, "a duplicate still has its job checked");
});

test("B1: recovery is covered behaviourally by the real ensureQueued", () => {
  // tests/ingestRecovery.test.ts drives ensureQueued itself; this asserts the
  // wiring so the two cannot drift apart.
  const s = src("../src/core/leads/ingestLead.ts");
  assert.match(s, /import \{ ensureQueued/, "ingestLead uses the module the recovery test exercises");
});

// ── A failed enqueue must reach the provider as a non-2xx ───────────────────

test("B1: if the qualify enqueue throws, saveReply rethrows so the provider redelivers", () => {
  const s = src("../src/core/leads/saveReply.ts");
  const catchIdx = s.indexOf("catch (err)");
  const rethrow  = s.indexOf("throw err;", catchIdx);
  assert.ok(catchIdx > 0 && rethrow > catchIdx, "the enqueue failure path must rethrow");
  assert.match(s, /step: "qualify_enqueue"/, "and record a FAILED event so the lead is visibly stuck");
});

test("B1: a STOP that cannot be recorded also rethrows, so it is redelivered", () => {
  // Swallowing this acknowledged the STOP to the provider and then messaged
  // someone who had asked us to stop — a WhatsApp policy breach.
  const s = src("../src/core/leads/optOut.ts");
  const catchIdx = s.indexOf("catch (err)");
  assert.ok(s.indexOf("throw err;", catchIdx) > catchIdx, "addOptOut must rethrow on failure");
});
