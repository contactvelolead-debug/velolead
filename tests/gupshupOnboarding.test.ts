/**
 * Unit test for the Gupshup onboarding app-name helper (pure mapping).
 * Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeGupshupAppName } from "../src/messaging/whatsapp/providers/gupshupOnboarding";

test("sanitizeGupshupAppName: velolead-prefixed, alphanumeric only, bounded length", () => {
  assert.equal(sanitizeGupshupAppName("clxyz123"), "veloleadclxyz123");
  // Strips non-alphanumerics from cuid-like ids.
  assert.equal(sanitizeGupshupAppName("org_with-dashes.and"), "veloleadorgwithdashesand");
  // Caps the org slug at 24 chars (keeps the Gupshup app name within limits).
  assert.match(sanitizeGupshupAppName("a".repeat(40)), /^velolead[a-z0-9]{24}$/);
  // Mixed-case ids are preserved (alphanumeric), never blank.
  assert.match(sanitizeGupshupAppName("cuidAbc123"), /^velolead[a-zA-Z0-9]+$/);
});
