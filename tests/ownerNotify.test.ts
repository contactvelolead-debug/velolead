/**
 * Unit tests for per-org owner-number resolution (multi-tenant correctness).
 * Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeWaNumber, resolveOwnerWhatsappNumber } from "../src/core/org/ownerNotify";

test("normalizeWaNumber: formats any Indian input to country-code digits", () => {
  assert.equal(normalizeWaNumber("+91 98765-43210"), "919876543210");
  assert.equal(normalizeWaNumber("9876543210"), "919876543210");
  assert.equal(normalizeWaNumber("919876543210"), "919876543210");
  assert.equal(normalizeWaNumber("0091 98765 43210"), "919876543210");
  assert.equal(normalizeWaNumber("09876543210"), "919876543210");
  assert.equal(normalizeWaNumber(""), "");
  assert.equal(normalizeWaNumber(null), "");
  assert.equal(normalizeWaNumber(undefined), "");
});

test("resolveOwnerWhatsappNumber: per-org config wins over the env default", () => {
  const orgConfig = { ownerWhatsappNumber: "919999900001" };
  const envDefault = "919000000000";
  // Must route to the org's OWN number, never the shared global default.
  assert.equal(resolveOwnerWhatsappNumber(orgConfig, envDefault), "919999900001");
});

test("resolveOwnerWhatsappNumber: env is used ONLY as a last resort", () => {
  assert.equal(resolveOwnerWhatsappNumber({}, "919000000000"), "919000000000");
  assert.equal(resolveOwnerWhatsappNumber(null, "919000000000"), "919000000000");
  assert.equal(resolveOwnerWhatsappNumber({ ownerWhatsappNumber: "  " }, "919000000000"), "919000000000");
});

test("resolveOwnerWhatsappNumber: null when neither org nor env is set", () => {
  assert.equal(resolveOwnerWhatsappNumber({}, ""), null);
  assert.equal(resolveOwnerWhatsappNumber(null, ""), null);
});

test("two orgs resolve to their OWN owner numbers, never a shared global", () => {
  const envDefault = "919000000000";
  const orgA = { ownerWhatsappNumber: "919999900001" };
  const orgB = { ownerWhatsappNumber: "919999900002" };

  const a = resolveOwnerWhatsappNumber(orgA, envDefault);
  const b = resolveOwnerWhatsappNumber(orgB, envDefault);

  assert.equal(a, "919999900001");
  assert.equal(b, "919999900002");
  assert.notEqual(a, b);
  assert.notEqual(a, envDefault);
  assert.notEqual(b, envDefault);
});

// ── One number in both places ────────────────────────────────────────────────
// WhatsApp will not deliver a message from a number to itself. When the owner's
// alert number IS the business number, every owner send must skip WhatsApp and
// take its no-owner-number path (email, for the hot-lead alert).

import { readFileSync } from "node:fs";
import {
  businessNumbersOf,
  ownerNumberIsBusinessNumber,
  resolveOwnerAlertPhone,
} from "../src/core/org/ownerNotify";

test("businessNumbersOf: reads the Meta display number and the Gupshup source number, normalised", () => {
  assert.deepEqual(businessNumbersOf({ displayPhoneNumber: "+91 98765 43210" }), ["919876543210"]);
  assert.deepEqual(businessNumbersOf({ providerConfig: { sourceNumber: "9876500000" } }), ["919876500000"]);
  assert.deepEqual(businessNumbersOf(null), []);
  assert.deepEqual(businessNumbersOf({ displayPhoneNumber: null, providerConfig: null }), []);
});

test("resolveOwnerAlertPhone: the owner's own different number is used, unchanged", () => {
  const wa = { displayPhoneNumber: "919876500000" };
  assert.equal(resolveOwnerAlertPhone({ ownerWhatsappNumber: "919999900001" }, "", wa), "919999900001");
  assert.equal(ownerNumberIsBusinessNumber({ ownerWhatsappNumber: "919999900001" }, "", wa), false);
});

test("resolveOwnerAlertPhone: null when the owner number IS the business number, in any format", () => {
  const meta    = { displayPhoneNumber: "+91 98765 00000" };
  const gupshup = { providerConfig: { sourceNumber: "919876500000" } };
  for (const wa of [meta, gupshup]) {
    assert.equal(resolveOwnerAlertPhone({ ownerWhatsappNumber: "98765 00000" }, "", wa), null);
    assert.equal(ownerNumberIsBusinessNumber({ ownerWhatsappNumber: "98765 00000" }, "", wa), true);
  }
});

test("resolveOwnerAlertPhone: with WhatsApp not connected yet, the owner number stands", () => {
  assert.equal(resolveOwnerAlertPhone({ ownerWhatsappNumber: "919999900001" }, "", null), "919999900001");
});

test("[wiring] every place that MESSAGES the owner refuses the business number", () => {
  for (const file of [
    "src/core/pipeline/alertSalesperson.ts",
    "src/core/pipeline/nudgeOwner.ts",
    "src/core/pipeline/confirmAppointment.ts",
    "src/core/pipeline/screenInbound.ts",
    "src/core/pipeline/sendDailyAgenda.ts",
    "src/core/pipeline/sendWarmDigest.ts",
  ]) {
    const s = readFileSync(file, "utf8");
    assert.ok(s.includes("resolveOwnerAlertPhone("), `${file} must resolve the owner via resolveOwnerAlertPhone`);
    assert.ok(!s.includes("resolveOwnerWhatsappNumber("), `${file} must not message the raw typed number`);
  }
  // The settings guard and the setup notice share the same definition.
  assert.ok(readFileSync("src/app/(dashboard)/settings/org/actions.ts", "utf8").includes("businessNumbersOf(wa)"));
  assert.ok(readFileSync("src/core/org/setupStatus.ts", "utf8").includes("ownerNumberIsBusinessNumber("));
});
