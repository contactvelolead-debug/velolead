/**
 * Unit tests for Gupshup default-template helpers (pure mapping — no network).
 * Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_GUPSHUP_TEMPLATES,
  buildTemplateExample,
  summarizeTemplateStatus,
  summarizeBookingTemplateStatus,
} from "../src/messaging/whatsapp/providers/gupshupOnboarding";
import {
  CORE_TEMPLATE_KEYS,
  BOOKING_TEMPLATE_KEYS,
} from "../src/messaging/whatsapp/defaultTemplates";
import { bookingTemplatesApproved } from "../src/messaging/whatsapp/waCreds";

test("default templates: 5 keys, placeholder count matches sample count", () => {
  const keys = DEFAULT_GUPSHUP_TEMPLATES.map((t) => t.key).sort();
  assert.deepEqual(keys, [
    "appointmentConfirmed", "appointmentReminder", "followUp", "leadReply", "ownerAlert",
  ]);

  for (const t of DEFAULT_GUPSHUP_TEMPLATES) {
    const placeholders = Array.from(t.content.matchAll(/\{\{(\d+)\}\}/g), (m) => Number(m[1]));
    const maxIdx = placeholders.length ? Math.max(...placeholders) : 0;
    // every {{n}} has a sample, and there are no extra samples
    assert.equal(maxIdx, t.samples.length, `${t.elementName}: max {{n}} must equal sample count`);
  }

  // owner alert mirrors sendWhatsAppOwnerAlert's 4 params, in order
  const owner = DEFAULT_GUPSHUP_TEMPLATES.find((t) => t.key === "ownerAlert")!;
  assert.equal(owner.samples.length, 4);
});

test("buildTemplateExample: fills {{1}}, {{2}}, … with sample values", () => {
  assert.equal(
    buildTemplateExample("Namaste {{1}}! Aapka {{2}}", ["Rahul", "order"]),
    "Namaste Rahul! Aapka order",
  );
  // missing sample → stable placeholder, never throws
  assert.equal(buildTemplateExample("Hi {{1}} {{2}}", ["A"]), "Hi A sample2");
});

test("summarizeTemplateStatus: approved only when all 3 CORE are APPROVED", () => {
  assert.equal(summarizeTemplateStatus(["APPROVED", "APPROVED", "APPROVED"]), "approved");
  assert.equal(summarizeTemplateStatus(["APPROVED", "PENDING", "APPROVED"]), "pending");
  assert.equal(summarizeTemplateStatus(["APPROVED", "REJECTED", "APPROVED"]), "rejected");
  assert.equal(summarizeTemplateStatus(["APPROVED", "APPROVED"]), "pending"); // incomplete (only 2)
  assert.equal(summarizeTemplateStatus([]), "pending");
});

// ── The regression guard ─────────────────────────────────────────────────────
// Adding booking templates to DEFAULT_TEMPLATES must NEVER change what "ready to
// send" means. If readiness ever counted all 5 again, every already-approved org
// would flip to "pending", templatesPending() would defer first contact, and
// every new lead would sit uncontacted until Meta approved two templates the org
// may never use. That is a lead-delaying, launch-breaking regression, so it gets
// an explicit test rather than a comment.

test("readiness gates on CORE templates only — booking templates never delay first contact", () => {
  assert.equal(CORE_TEMPLATE_KEYS.length, 3);
  assert.equal(BOOKING_TEMPLATE_KEYS.length, 2);
  assert.equal(DEFAULT_GUPSHUP_TEMPLATES.length, CORE_TEMPLATE_KEYS.length + BOOKING_TEMPLATE_KEYS.length);

  // The exact production scenario: 3 core approved, 2 booking still pending.
  assert.equal(
    summarizeTemplateStatus(["APPROVED", "APPROVED", "APPROVED"]),
    "approved",
    "an org with its core templates approved must stay ready while booking templates are pending",
  );
  // …and a REJECTED booking template must not poison core readiness either.
  assert.equal(summarizeBookingTemplateStatus(["REJECTED", "APPROVED"]), "rejected");
  assert.equal(summarizeTemplateStatus(["APPROVED", "APPROVED", "APPROVED"]), "approved");
});

test("summarizeBookingTemplateStatus: approved only when BOTH booking templates are", () => {
  assert.equal(summarizeBookingTemplateStatus(["APPROVED", "APPROVED"]), "approved");
  assert.equal(summarizeBookingTemplateStatus(["APPROVED", "PENDING"]),  "pending");
  assert.equal(summarizeBookingTemplateStatus(["APPROVED"]),             "pending"); // incomplete
  assert.equal(summarizeBookingTemplateStatus([]),                       "pending");
});

test("bookingTemplatesApproved blocks reminders only for a provisioned, unapproved Gupshup org", () => {
  const gupshup = (bookingTemplateStatus?: string) => ({
    phoneNumberId: "app1", accessToken: "k", provider: "gupshup",
    providerConfig: bookingTemplateStatus === undefined ? {} : { bookingTemplateStatus },
  });

  assert.equal(bookingTemplatesApproved(gupshup("approved")), true);
  assert.equal(bookingTemplatesApproved(gupshup("pending")),  false); // dormant
  assert.equal(bookingTemplatesApproved(gupshup("rejected")), false);
  // Never auto-provisioned → assume the org owns its templates and let the send try.
  assert.equal(bookingTemplatesApproved(gupshup(undefined)), true);
  // meta_cloud orgs manage their own templates entirely.
  assert.equal(bookingTemplatesApproved({ phoneNumberId: "p", accessToken: "k" }), true);
  assert.equal(bookingTemplatesApproved(null), true);
});
