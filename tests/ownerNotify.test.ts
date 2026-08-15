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
