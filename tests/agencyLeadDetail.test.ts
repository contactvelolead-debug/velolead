/**
 * An agency must be able to open a client's lead, read the conversation, and
 * reply as that client.
 *
 * Before this, the agency's client view stopped at the lead LIST — there was no
 * detail route — and a client org is created with no users, so nobody could sign
 * in as the client either. Nobody on earth could read what the AI had said to a
 * client's lead, which is the second question every agency asks.
 *
 * The view is shared with the owner's own lead page, so these tests also pin the
 * things that sharing could break: the reply and status actions must act on the
 * CLIENT (resolved through requireManagedOrg, never the raw id), refresh the
 * agency's page rather than /leads, keep WhatsApp's 24-hour rule, and leave a
 * solo org's salesperson able to reply to their own leads as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveManagedTarget } from "@/auth/managedOrgRules";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const AGENCY_PAGE = src("../src/app/(dashboard)/agency/client/[orgId]/leads/[leadId]/page.tsx");
const LIST_PAGE   = src("../src/app/(dashboard)/agency/client/[orgId]/leads/page.tsx");
const OWNER_PAGE  = src("../src/app/(dashboard)/leads/[leadId]/page.tsx");
const DETAIL      = src("../src/app/(dashboard)/leads/[leadId]/LeadDetail.tsx");
const ACTIONS     = src("../src/app/(dashboard)/leads/[leadId]/actions.ts");
const COMPOSE     = src("../src/app/(dashboard)/leads/[leadId]/ComposeBox.tsx");

/** The source of one exported function, up to the next top-level export. */
function fn(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}(`);
  assert.ok(start >= 0, `${name} must exist`);
  const next = source.indexOf("\nexport ", start + 1);
  return source.slice(start, next === -1 ? undefined : next);
}

// ── The page ─────────────────────────────────────────────────────────────────

test("the list rows open the detail page", () => {
  assert.match(LIST_PAGE, /href=\{`\/agency\/client\/\$\{clientOrgId\}\/leads\/\$\{lead\.id\}`\}/);
});

test("the detail page calls requireAgencyAccess itself, not only via the layout", () => {
  assert.match(AGENCY_PAGE, /await requireAgencyAccess\(params\.orgId\)/);
});

test("the page reads with the org from the MATCHED row, never params.orgId", () => {
  // requireAgencyAccess only returns a client whose agencyId is the caller and
  // that is not archived. Passing params.orgId through instead would make that
  // check decorative.
  assert.match(AGENCY_PAGE, /orgId=\{clientOrgId\}/);
  assert.match(AGENCY_PAGE, /targetOrgId=\{clientOrgId\}/);
  assert.doesNotMatch(AGENCY_PAGE, /orgId=\{params\.orgId\}/);
});

test("every read in the shared view is scoped by the org it was handed", () => {
  // This is what makes another agency's lead id a 404: the lead is fetched with
  // (clientOrgId, leadId), so a lead from any other org matches no row.
  assert.match(DETAIL, /leadRepo\.findByIdWithConversation\(orgId, leadId\)/);
  assert.match(DETAIL, /getContactIssue\(orgId, leadId\)/);
  assert.match(DETAIL, /if \(!lead\) notFound\(\)/);
  for (const model of ["event", "followUpStep", "appointment"]) {
    assert.match(DETAIL, new RegExp(`db\\.${model}\\.find\\w+\\(\\{\\s*where:\\s*\\{ orgId, leadId`),
      `${model} must be read with orgId in the where`);
  }
});

test("the shared view does no auth of its own — both callers do", () => {
  assert.doesNotMatch(DETAIL, /from "@\/auth\/|await require\w+\(|params\./);
  assert.match(OWNER_PAGE, /const \{ orgId \} = await requireOrg\(\)/);
});

test("the reassign control is absent from the agency page", () => {
  // A client org has no users, so reassign is meaningless — and an empty picker
  // reads as a bug. It must be gated off, not shown empty.
  assert.match(DETAIL, /const canReassign = !targetOrgId;/);
  assert.match(DETAIL, /\{canReassign && orgUsers\.length > 1 && \(/);
  assert.equal(DETAIL.match(/<ReassignSelect/g)?.length, 1, "exactly one, gated, ReassignSelect");
  assert.doesNotMatch(AGENCY_PAGE, /ReassignSelect|updateAssignee/);
});

test("the reply box and status buttons carry the client's org to the actions", () => {
  assert.match(DETAIL, /<ComposeBox leadId=\{leadId\} targetOrgId=\{targetOrgId\} \/>/);
  assert.match(DETAIL, /updateLeadStatus\(leadId, value, targetOrgId\)/);
  assert.match(COMPOSE, /sendMessage\(leadId, text, targetOrgId\)/);
});

// ── The actions ──────────────────────────────────────────────────────────────

test("cross-org lead actions resolve their org through requireManagedOrg", () => {
  assert.match(ACTIONS, /return requireManagedOrg\(targetOrgId\);/);
  assert.match(fn(ACTIONS, "sendMessage"), /await resolveLeadOrg\(targetOrgId\)/);
  assert.match(fn(ACTIONS, "updateLeadStatus"), /await resolveLeadOrg\(targetOrgId\)/);
});

test("the actions use the RETURNED org id, never the input id, for any query", () => {
  // targetOrgId is untrusted form input. It may appear in the signature and the
  // one call that authorizes it — nowhere else.
  for (const name of ["sendMessage", "updateLeadStatus"]) {
    const body = fn(ACTIONS, name);
    const uses = body.match(/targetOrgId/g)?.length ?? 0;
    assert.equal(uses, 2, `${name}: targetOrgId only in the signature and resolveLeadOrg()`);
    assert.match(body, /\(\{ orgId, managed \} = await resolveLeadOrg|const \{ orgId, managed \} = await resolveLeadOrg/);
  }
});

test("a solo org's salesperson can still reply — the own-org path keeps requireOrg", () => {
  // requireManagedOrg demands ADMIN even for your own org. Routing the no-target
  // case through it would lock every SALESPERSON out of their own leads.
  assert.match(ACTIONS, /if \(!targetOrgId\) \{\s*const \{ orgId \} = await requireOrg\(\);/);
});

test("an agency reply refreshes the agency's page, not /leads", () => {
  assert.match(ACTIONS, /managed \? `\/agency\/client\/\$\{orgId\}\/leads` : "\/leads"/);
  const send = fn(ACTIONS, "sendMessage");
  assert.doesNotMatch(send, /revalidatePath\(`\/leads/);
  assert.ok((send.match(/revalidatePath\(paths\.detail\)/g)?.length ?? 0) >= 2,
    "both the saved and the delivered-but-unsaved branches must refresh");
});

test("an authorization failure is reported to the sender, not swallowed", () => {
  const send = fn(ACTIONS, "sendMessage");
  assert.match(send, /ManagedOrgAccessError\) return \{ error:/);
  assert.match(send, /AdminRequiredError\)\s+return \{ error:/);
  assert.match(send, /throw err;/, "anything else (including the sign-in redirect) must propagate");
});

test("the 24-hour WhatsApp window is still enforced", () => {
  const send = fn(ACTIONS, "sendMessage");
  assert.match(ACTIONS, /const WHATSAPP_WINDOW_MS = 24 \* 60 \* 60 \* 1000;/);
  assert.match(send, /if \(!windowOpen\) \{/);
  assert.ok(send.indexOf("if (!windowOpen)") < send.indexOf("sendWAText("),
    "the window check must run before the send");
});

// ── Another agency's client ──────────────────────────────────────────────────

test("a lead of ANOTHER agency's client cannot be replied to", () => {
  // requireManagedOrg looks up { id: target, agencyId: caller }. For another
  // agency's client that finds no row, and the rule refuses.
  const admin = { orgId: "agency_a", role: "ADMIN" };
  assert.equal(resolveManagedTarget(admin, "client_of_b", "AGENCY", null).kind, "forbidden");
  // A non-agency cannot reach any other org at all.
  assert.equal(resolveManagedTarget(admin, "client_of_b", "SOLO", "client_of_b").kind, "forbidden");
});

test("a lead of ANOTHER agency's client cannot be opened", () => {
  const guard = src("../src/auth/requireAgencyAccess.ts");
  assert.match(guard, /where:\s*\{ id: clientOrgId, agencyId: agencyOrgId, \.\.\.ACTIVE_CLIENT \}/);
  assert.match(guard, /if \(!clientOrg\) \{\s*\/\/[^\n]*\n\s*redirect\("\/agency"\)/);
});
