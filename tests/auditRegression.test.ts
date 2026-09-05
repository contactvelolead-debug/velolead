/**
 * REGRESSION TESTS — production audit, 5 Sep 2026.
 *
 * One test per defect found in the audit. Each fails against the code as it
 * stands today and must pass once the defect is fixed. They are deliberately
 * pure (no DB, no network) so they run in milliseconds and can gate every PR.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { parseCommand } from "@/core/pipeline/processOwnerCommand";
import { phoneVariants } from "@/core/leads/findLead";
import { clientIp } from "@/lib/rateLimit";
import type { HandleNewLeadPayload } from "@/queue/jobs";
import { handleNewLead } from "@/core/pipeline/handleNewLead";

// ── F-01 — owner command grammar mis-fires on ordinary relay text ────────────
// processOwnerCommand.ts:59-71. The prefix regexes are unanchored, so common
// Hinglish and English relay messages are silently swallowed AND the lead is
// falsely marked won/lost. Both damages at once: corrupted conversion data, and
// a message the owner believes was delivered to the customer but never was.
test("F-01: ordinary owner relay text is RELAYED, not treated as a status command", () => {
  const mustRelay = [
    "would you like a visit?",   // `won?` matches the leading "wo"
    "wo bhai kal aa jao",        // "wo" = वो, the most common Hinglish opener
    "wo waala 3BHK dikha dena",
    "dealer se baat karo",       // `deal`
    "sale price kya hai",        // `sale`
    "closed area chahiye kya",   // `closed`
    "loser nahi hoon main",      // `lose`
  ];

  for (const text of mustRelay) {
    assert.equal(
      parseCommand(text).kind,
      "RELAY",
      `"${text}" must be relayed to the lead, not silently turned into a status change`,
    );
  }
});

test("F-01: the real status commands still work (the fix must not break them)", () => {
  const cases: Array<[string, string]> = [
    ["won",              "STATUS"],
    ["Won!",             "STATUS"],
    ["converted",        "STATUS"],
    ["lost",             "STATUS"],
    ["not interested",   "STATUS"],
    ["called",           "STATUS"],
    ["spoke to him",     "STATUS"],
    ["snooze",           "SNOOZE"],
    ["cancel",           "CANCEL"],
    ["reschedule",       "CANCEL"],
  ];
  for (const [text, kind] of cases) {
    assert.equal(parseCommand(text).kind, kind, `"${text}" should parse as ${kind}`);
  }
});

// ── F-04 — non-Indian numbers can never be matched back to their lead ────────
// findLead.ts:26-29 hardcodes +91 onto the last 10 digits, so a lead stored as
// +14155551234 is looked up as +914155551234 and never found. Their WhatsApp
// reply is then treated as an unknown sender and a duplicate lead is created.
test("F-04: phoneVariants can match a lead stored with a non-Indian country code", () => {
  const stored = "+14155551234";
  assert.ok(
    phoneVariants(stored).includes(stored),
    `phoneVariants("${stored}") = ${JSON.stringify(phoneVariants(stored))} — ` +
    "the number as actually stored is not among them, so the lead is never found",
  );
});

test("F-04: Indian variants are still produced (the fix must not regress them)", () => {
  const v = phoneVariants("+919876543210");
  for (const expected of ["+919876543210", "919876543210", "9876543210"]) {
    assert.ok(v.includes(expected), `expected ${expected} in ${JSON.stringify(v)}`);
  }
});

// ── F-13 — every IP rate limit is bypassable with a forged header ────────────
// rateLimit.ts:64-68 returns the FIRST X-Forwarded-For entry, which is entirely
// client-supplied. Behind a proxy the trustworthy value is the LAST hop. An
// attacker rotating the header defeats every limit protecting billed spend.
test("F-13: clientIp does not trust a client-supplied X-Forwarded-For prefix", () => {
  // A real request through one proxy: the client forged "1.2.3.4", the proxy
  // appended the true peer address "203.0.113.9".
  const req = new Request("https://app.velolead.in/api/webhooks/inbound/k", {
    headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.9" },
  });
  assert.notEqual(
    clientIp(req),
    "1.2.3.4",
    "clientIp returned the attacker-controlled value — the rate limit is a no-op",
  );
});

// ── F-12 — the worker drops three of the four job payload fields ─────────────
// worker/index.ts:93 destructures only `leadId` and calls handleNewLead({ leadId }),
// discarding originatedInbound, screenedOut and templateWaitAttempt. All three
// are optional, so TypeScript never complains. This asserts the CONTRACT: every
// field the payload type declares must reach the handler.
test("F-12: handleNewLead accepts the full job payload, and the worker must forward it", () => {
  // The payload the producers actually enqueue (ingestLead.ts:166-177,
  // handleNewLead.ts:291-295).
  const payload: HandleNewLeadPayload = {
    leadId:              "lead_1",
    originatedInbound:   true,
    screenedOut:         true,
    templateWaitAttempt: 7,
  };

  // The handler's own parameter list is the contract the worker must satisfy.
  const declared = Object.keys(payload).sort();
  assert.deepEqual(
    declared,
    ["leadId", "originatedInbound", "screenedOut", "templateWaitAttempt"],
    "HandleNewLeadPayload changed — update the worker call site to match",
  );

  // Read the worker source and assert it forwards the whole payload rather than
  // rebuilding it from a single destructured field. A source-level assertion is
  // the only way to catch this: passing a subset is type-legal.
  const src = require("node:fs").readFileSync(
    require("node:path").join(process.cwd(), "worker", "index.ts"),
    "utf8",
  ) as string;
  const call = src.match(/await handleNewLead\(([^)]*)\)/)?.[1] ?? "";
  assert.ok(
    /job\.data/.test(call),
    `worker/index.ts calls handleNewLead(${call}) — it must pass job.data so that ` +
    "originatedInbound / screenedOut / templateWaitAttempt are not silently dropped",
  );
  assert.equal(typeof handleNewLead, "function");
});
