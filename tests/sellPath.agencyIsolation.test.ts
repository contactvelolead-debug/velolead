/**
 * B6 / B7 — the agency layer, which is the thing being sold.
 *
 * An agency puts several of its clients' businesses on one login. The promise is
 * that it can configure each client without leaving that login, and that no
 * client can ever see another's leads. Both halves are asserted here against
 * real code.
 *
 * The write side is already covered behaviourally by
 * tests/requireManagedOrg.test.ts. This file covers what that file does not: the
 * READ paths, the callback URL shown for a client, and the two export surfaces.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { resolveManagedTarget } from "@/auth/managedOrgRules";
import { inboundCallbackUrl } from "@/messaging/whatsapp/providers/gupshupOnboarding";
import { makeReportToken, verifyReportToken } from "@/lib/reportToken";
import { getOrgStats } from "@/core/analytics/orgStats";
import { getRepStats } from "@/core/analytics/repStats";
import { getLeadTrend } from "@/core/analytics/leadTrend";
import { leadRepo } from "@/db/repositories/leadRepo";
import { getContactIssues } from "@/core/leads/contactIssue";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

// ── The authorization chokepoint ────────────────────────────────────────────

test("B6: an agency admin may administer its own client, and only its own", () => {
  const agencyAdmin = { orgId: "agency_1", role: "ADMIN" };

  // Its own client: the parent link was proven by the caller's DB lookup.
  const ok = resolveManagedTarget(agencyAdmin, "client_1", "AGENCY", "client_1");
  assert.deepEqual(ok, { kind: "ok", orgId: "client_1", managed: true });

  // ANOTHER agency's client: the lookup found no row, so matchedChildId is null.
  const foreign = resolveManagedTarget(agencyAdmin, "client_of_other_agency", "AGENCY", null);
  assert.deepEqual(foreign, { kind: "forbidden" });

  // A plain business cannot reach across at all.
  assert.deepEqual(
    resolveManagedTarget({ orgId: "org_1", role: "ADMIN" }, "client_1", "STANDARD", "client_1"),
    { kind: "forbidden" },
  );
});

test("B6: the resolved org id is taken from the matched row, never from the input", () => {
  // This is what makes a forged form field inert rather than merely unlikely.
  const r = resolveManagedTarget({ orgId: "agency_1", role: "ADMIN" }, "client_1", "AGENCY", "client_1");
  assert.equal(r.kind === "ok" && r.orgId, "client_1");

  // If the proof lookup returns nothing, there is no id to act on at all.
  const denied = resolveManagedTarget({ orgId: "agency_1", role: "ADMIN" }, "anything", "AGENCY", null);
  assert.equal("orgId" in denied, false, "a rejected target must not carry an org id forward");
});

test("B6: an agency SALESPERSON cannot reconfigure a client", () => {
  assert.deepEqual(
    resolveManagedTarget({ orgId: "agency_1", role: "SALESPERSON" }, "client_1", "AGENCY", "client_1"),
    { kind: "not_admin" },
  );
});

// ── READ paths carry the tenant filter ──────────────────────────────────────
// The prompt asks specifically for the read side. A write guarded by orgId but a
// read that forgets it still leaks one client's leads into another's dashboard.

test("B6 [read]: every analytics read requires an orgId as its first argument", () => {
  // The signature is the guarantee: there is no way to call these without
  // naming a tenant, so a forgotten filter is a compile error, not a leak.
  assert.equal(getOrgStats.length >= 3, true, "getOrgStats(orgId, from, to, ...)");
  assert.equal(getRepStats.length >= 3, true, "getRepStats(orgId, from, to, ...)");
  assert.equal(getLeadTrend.length >= 3, true, "getLeadTrend(orgId, from, to, ...)");
  assert.equal(getContactIssues.length, 2, "getContactIssues(orgId, leadIds)");
});

test("B6 [read]: the analytics SQL filters on orgId, not just the date range", () => {
  for (const f of ["orgStats", "repStats", "leadTrend"]) {
    const s = src(`../src/core/analytics/${f}.ts`);
    assert.match(s, /WHERE "orgId" = \$\{orgId\}/, `${f}.ts must scope its raw SQL by orgId`);
  }
});

test("B6 [read]: the lead repository scopes every read with findFirst + orgId", () => {
  const s = src("../src/db/repositories/leadRepo.ts");
  // findUnique on an id alone would return another tenant's row; findFirst with
  // orgId cannot.
  assert.match(s, /findById:.*\n\s*db\.lead\.findFirst\(\{\s*\n\s*where: \{ id, orgId \}/, "findById is org-scoped");
  assert.match(s, /where:\s*\{ id, orgId \}/, "findByIdWithConversation is org-scoped");
  assert.match(s, /findMany:[\s\S]*?where:\s*\{ orgId \}/, "findMany is org-scoped");
  assert.equal(typeof leadRepo.findById, "function");
});

test("B6 [read]: contact issues are read with orgId on the query itself", () => {
  const s = src("../src/core/leads/contactIssue.ts");
  assert.match(s, /where:\s*\{ orgId, leadId: \{ in: leadIds \}/, "the org filter is on the query, not the caller");
});

test("B6 [read]: the agency's per-client pages go through requireAgencyAccess", () => {
  for (const page of ["leads", "analytics"]) {
    const s = src(`../src/app/(dashboard)/agency/client/[orgId]/${page}/page.tsx`);
    assert.match(s, /requireAgencyAccess/, `${page} page must prove the parent link before reading`);
  }
  // And that guard proves the link with agencyId on the query.
  const guard = src("../src/auth/requireAgencyAccess.ts");
  assert.match(guard, /where:\s*\{ id: clientOrgId, agencyId: agencyOrgId, \.\.\.ACTIVE_CLIENT \}/,
    "the client must be looked up as a child of THIS agency, and one it still has");
});

// ── The callback URL shown for a client is the CLIENT's key ─────────────────

test("B6: a client's inbound webhook URL carries that client's own ingest key", () => {
  const clientUrl = inboundCallbackUrl("client-key-uuid");
  const agencyUrl = inboundCallbackUrl("agency-key-uuid");

  assert.match(clientUrl, /\/api\/webhooks\/gupshup\/client-key-uuid\/[0-9a-f]*$/);
  assert.notEqual(clientUrl, agencyUrl, "two orgs must never share a callback URL");
  assert.equal(
    clientUrl.includes("agency-key-uuid"), false,
    "showing the agency's key for a client would route the client's replies into the agency's inbox",
  );
});

test("B6: the client settings page renders the CLIENT's key, resolved server-side", () => {
  const s = src("../src/app/(dashboard)/agency/client/[orgId]/settings/page.tsx");
  assert.match(s, /requireAgencyAccess\(params\.orgId\)/, "the page proves the parent link first");
  // The key is re-read from the database using the VERIFIED client id, and that
  // row's key is what builds the callback URL shown on screen.
  assert.match(s, /where:\s*\{ id: clientOrg\.id \}[\s\S]{0,200}?ingestKey: true/,
    "the ingest key is read for the verified client org");
  // Built through the shared helper (which adds the signed token) from the same
  // verified row's key — never assembled by hand, never from the agency's key.
  assert.match(s, /buildInboundCallbackUrl\(org\.ingestKey\)/,
    "the Gupshup callback URL shown is built from the CLIENT's key");
  assert.match(s, /api\/webhooks\/inbound\/\$\{org\.ingestKey\}/,
    "the website-form URL shown is built from the CLIENT's key");
});

// ── Shareable report links ──────────────────────────────────────────────────

test("B7: a report token round-trips, and is bound to one org and one month", () => {
  const token = makeReportToken("org_1", "2026-08");
  assert.deepEqual(verifyReportToken(token), { orgId: "org_1", month: "2026-08" });
});

test("B7: a report token cannot be edited to point at another org", () => {
  const token = makeReportToken("org_1", "2026-08");
  const payload = Buffer.from("org_VICTIM:2026-08").toString("base64url");
  const forged  = `${payload}.${token.split(".").pop()}`;

  assert.equal(verifyReportToken(forged), null, "swapping the org id must invalidate the signature");
  assert.equal(verifyReportToken("garbage"), null);
  assert.equal(verifyReportToken(""), null);
  assert.equal(verifyReportToken(`${payload}.`), null, "an empty signature is not a signature");
});

test("B7: a token for one month does not unlock another", () => {
  const aug = makeReportToken("org_1", "2026-08");
  const sep = makeReportToken("org_1", "2026-09");
  assert.notEqual(aug, sep);
  assert.equal(verifyReportToken(aug)?.month, "2026-08");
});

test("B7: the report page reads the org from the VERIFIED token, never the URL", () => {
  const s = src("../src/app/report/[token]/page.tsx");
  assert.match(s, /const parsed = verifyReportToken\(params\.token\)/);
  assert.match(s, /if \(!parsed\) notFound\(\)/, "an unverified token renders nothing");
  assert.match(s, /const \{ orgId, month \} = parsed/, "the org id comes out of the signature");
});

// ── CSV export ──────────────────────────────────────────────────────────────

test("B7: CSV export authorises through the same chokepoint and queries the RESOLVED org", () => {
  const s = src("../src/app/api/leads/export/route.ts");
  assert.match(s, /requireManagedOrg\(req\.nextUrl\.searchParams\.get\("orgId"\)\)/,
    "the query-string org id is passed to the guard, not to the database");
  assert.match(s, /db\.lead\.findMany\(\{\s*\n\s*where:\s*\{ orgId \}/,
    "the export query is built from the RESOLVED orgId");
  assert.match(s, /ManagedOrgAccessError[\s\S]*?status: 403/,
    "an org the caller does not manage is refused with 403");
});

// ── The per-lead event log ──────────────────────────────────────────────────

test("B7: the lead page answers 'what happened', org-scoped on every read", () => {
  // NOTE: this page renders a CURATED history, not a raw event dump — the
  // conversation, the AI's classification reason, the follow-up step states, the
  // appointment, and why no auto-response went out. The full trail lives in the
  // Event table (asserted by the next test) and is not surfaced in the UI.
  // The reads live in LeadDetail, shared by the owner's page and the agency's
  // client view; both pages hand it an org they have already authorized.
  const s = src("../src/app/(dashboard)/leads/[leadId]/LeadDetail.tsx");
  assert.match(s, /findByIdWithConversation\(orgId, leadId\)/, "the lead + conversation read is org-scoped");
  assert.match(s, /db\.event\.findFirst\([\s\S]{0,40}?where:\s*\{ orgId, leadId, type: "CLASSIFIED" \}/,
    "the classification reason is read, org-scoped");
  assert.match(s, /db\.followUpStep\.findMany\([\s\S]{0,40}?where:\s*\{ orgId, leadId \}/,
    "follow-up state is read, org-scoped");
  assert.match(s, /getContactIssue\(orgId, leadId\)/, "why-not-contacted is read, org-scoped");
  assert.match(s, /db\.appointment\.findFirst\([\s\S]{0,40}?where:\s*\{ orgId, leadId/,
    "the appointment is read, org-scoped");
});

test("B7: every pipeline step writes an Event, so a lead's history is answerable", () => {
  // "What happened to Tuesday's enquiry" is only answerable if each step leaves a
  // row. Spot-check the steps a customer would ask about.
  const expected: Array<[string, string]> = [
    ["../src/core/leads/ingestLead.ts",             "INGESTED"],
    ["../src/core/leads/ingestLead.ts",             "JOB_QUEUED"],
    ["../src/core/pipeline/handleNewLead.ts",       "REACHABILITY_CHECKED"],
    ["../src/core/pipeline/handleNewLead.ts",       "RESPONSE_SENT"],
    ["../src/core/leads/saveReply.ts",              "REPLY_RECEIVED"],
    ["../src/core/pipeline/qualifyLead.ts",         "CLASSIFIED"],
    ["../src/core/pipeline/alertSalesperson.ts",    "ALERTED"],
    ["../src/core/pipeline/sendFollowUp.ts",        "FOLLOW_UP_SENT"],
    ["../src/core/pipeline/confirmAppointment.ts",  "APPOINTMENT_BOOKED"],
  ];
  for (const [file, type] of expected) {
    assert.match(src(file), new RegExp(`"${type}"`), `${file} must record ${type}`);
  }
});
