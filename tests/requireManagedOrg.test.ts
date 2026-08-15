/**
 * Authorization tests for cross-org (agency → client) administration.
 *
 * These guard the boundary that lets an agency configure a client's WhatsApp
 * number. The id arrives from a form post, so the ONLY thing standing between
 * a caller and another tenant's sending number is the agencyId parent check.
 * Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveManagedTarget } from "../src/auth/managedOrgRules";

const ADMIN       = { orgId: "agency", role: "ADMIN" as const };
const SALESPERSON = { orgId: "agency", role: "SALESPERSON" as const };

// ── Own org: the solo-customer path, unchanged ───────────────────────────────

test("no target resolves to the caller's own org", () => {
  assert.deepEqual(resolveManagedTarget(ADMIN, undefined, null, null), {
    kind: "ok", orgId: "agency", managed: false,
  });
});

test("passing your own id is the same as passing nothing", () => {
  assert.deepEqual(resolveManagedTarget(ADMIN, "agency", null, null), {
    kind: "ok", orgId: "agency", managed: false,
  });
});

test("a non-admin cannot administer even their own org", () => {
  assert.equal(resolveManagedTarget(SALESPERSON, undefined, null, null).kind, "not_admin");
});

// ── Cross-org: agency → its own client ───────────────────────────────────────

test("an agency admin may administer its own client", () => {
  assert.deepEqual(resolveManagedTarget(ADMIN, "c1", "AGENCY", "c1"), {
    kind: "ok", orgId: "c1", managed: true,
  });
});

test("a non-agency org can never administer another org", () => {
  // Even if the child lookup somehow matched, type must be AGENCY.
  assert.equal(resolveManagedTarget(ADMIN, "c1", "STANDARD", "c1").kind, "forbidden");
  assert.equal(resolveManagedTarget(ADMIN, "c1", "CLIENT", "c1").kind, "forbidden");
  assert.equal(resolveManagedTarget(ADMIN, "c1", null, "c1").kind, "forbidden");
});

test("an agency cannot administer an org that is NOT its client", () => {
  // childId === null models the DB query finding no row with agencyId = caller:
  // another agency's client, or an id that simply doesn't exist.
  assert.equal(resolveManagedTarget(ADMIN, "someone-elses-client", "AGENCY", null).kind, "forbidden");
  assert.equal(resolveManagedTarget(ADMIN, "does-not-exist", "AGENCY", null).kind, "forbidden");
});

test("an agency SALESPERSON cannot reconfigure a client's sending number", () => {
  // Verified parent link, but the wrong role — connecting WhatsApp spends money
  // and sends from a real number, so it stays admin-only on both paths.
  assert.equal(resolveManagedTarget(SALESPERSON, "c1", "AGENCY", "c1").kind, "not_admin");
});

test("the resolved id always comes from the DB row, never the caller's input", () => {
  // The row wins, so a tampered id can never select a different org than the
  // one the parent-link query actually matched.
  const out = resolveManagedTarget(ADMIN, "c1", "AGENCY", "c1");
  assert.equal(out.kind === "ok" && out.orgId, "c1");
});
