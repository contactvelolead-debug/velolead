/**
 * A client business's owner emails must reach SOMEONE — its agency — and only
 * ever its own agency.
 *
 * A client org has no users, and in production the env default is blank, so the
 * old rep → admin → env chain reached nobody: a HOT lead whose WhatsApp alert
 * failed was told to no one. pickOwnerEmailRecipient escalates to the managing
 * agency's admin instead, and all three owner-email paths use it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pickOwnerEmailRecipient } from "../src/core/org/ownerAlertEmail";

const base = {
  orgId:       "client_1",
  rep:         null,
  orgAdmin:    null,
  client:      null,
  agencyAdmin: null,
  envDefault:  "",
};

test("an assigned rep is told first, with the org's own leads link", () => {
  const r = pickOwnerEmailRecipient({
    ...base,
    rep:      { email: "rep@biz.in", name: "Rep" },
    orgAdmin: { email: "admin@biz.in", name: "Admin" },
  });
  assert.deepEqual(r, { email: "rep@biz.in", name: "Rep", leadsPath: "/leads", subjectPrefix: "", viaAgency: false });
});

test("a standard business with an admin is unchanged — never escalated", () => {
  const r = pickOwnerEmailRecipient({ ...base, orgAdmin: { email: "admin@biz.in", name: null } });
  assert.equal(r?.email, "admin@biz.in");
  assert.equal(r?.viaAgency, false);
  assert.equal(r?.leadsPath, "/leads");
});

test("a client with no users escalates to ITS agency's admin, labelled and linked correctly", () => {
  const r = pickOwnerEmailRecipient({
    ...base,
    client:      { name: "Sharma Interiors", archived: false },
    agencyAdmin: { email: "owner@agency.in", name: "Agency Owner" },
  });
  assert.equal(r?.email, "owner@agency.in");
  assert.equal(r?.viaAgency, true);
  assert.equal(r?.subjectPrefix, "[Sharma Interiors] ");
  // The agency opens a client's leads under /agency — /leads would show its own list.
  assert.equal(r?.leadsPath, "/agency/client/client_1/leads");
});

test("the client's own admin, if it ever has one, beats the agency", () => {
  const r = pickOwnerEmailRecipient({
    ...base,
    orgAdmin:    { email: "client@biz.in", name: null },
    client:      { name: "Sharma Interiors", archived: false },
    agencyAdmin: { email: "owner@agency.in", name: null },
  });
  assert.equal(r?.email, "client@biz.in");
  assert.equal(r?.viaAgency, false);
});

test("an ARCHIVED client has left its agency and never escalates to it", () => {
  const r = pickOwnerEmailRecipient({
    ...base,
    client:      { name: "Old Client", archived: true },
    agencyAdmin: { email: "owner@agency.in", name: null },
  });
  assert.equal(r, null);
});

test("a non-client org never escalates, even if an agency admin were supplied", () => {
  const r = pickOwnerEmailRecipient({ ...base, client: null, agencyAdmin: { email: "owner@agency.in", name: null } });
  assert.equal(r, null);
});

test("with nobody at all the result is null, so the caller records FAILED", () => {
  assert.equal(pickOwnerEmailRecipient(base), null);
});

test("the env default is only a last resort", () => {
  const r = pickOwnerEmailRecipient({ ...base, envDefault: "dev@local.test" });
  assert.equal(r?.email, "dev@local.test");
  assert.equal(r?.viaAgency, false);
});

test("[source] the agency is read from the client's own row and must really be an AGENCY", () => {
  const s = readFileSync("src/core/org/ownerAlertEmail.ts", "utf8");
  assert.match(s, /select:\s*\{\s*name: true, type: true, agencyId: true, archivedAt: true\s*\}/);
  assert.match(s, /org\?\.type === "CLIENT" && org\.agencyId/);
  assert.match(s, /orgId: org\.agencyId, role: "ADMIN", org: \{ type: "AGENCY" \}/);
});

test("[wiring] all three owner-email paths use the one resolver, none resolves inline", () => {
  for (const file of [
    "src/core/pipeline/alertSalesperson.ts",
    "src/core/pipeline/sendDailyAgenda.ts",
    "src/core/pipeline/sendWarmDigest.ts",
  ]) {
    const s = readFileSync(file, "utf8");
    assert.ok(s.includes("resolveOwnerEmailRecipient("), `${file} must use resolveOwnerEmailRecipient`);
    assert.ok(!/role:\s*"ADMIN"/.test(s), `${file} must not look up the admin inline any more`);
    assert.ok(s.includes("recipient.subjectPrefix"), `${file} must label a client's email for the agency`);
    assert.ok(s.includes("recipient.leadsPath"), `${file} must link to a page the recipient can open`);
  }
});
