/**
 * Human takeover: when a PERSON replies to a lead, the AI steps back on that lead
 * until the owner hands it back.
 *
 * Three ways a person replies, all wired to the same markHumanTakeover:
 *   • from the WhatsApp Business app on a coexistence number (Meta echo),
 *   • from the dashboard reply box,
 *   • by relaying through WhatsApp ("wo bhai kal aa jao").
 *
 * Tests marked [source] / [wiring] assert ordering or wiring inside a module that
 * cannot be observed without a live database, against the real source.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isAiPaused } from "../src/core/leads/humanTakeover";
import { echoBody } from "../src/core/leads/takeoverMessages";

const src = (p: string) => readFileSync(p, "utf8");
const code = (p: string) =>
  src(p).replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

test("isAiPaused: only a set timestamp pauses — null and a missing column mean AI active", () => {
  assert.equal(isAiPaused({ aiPausedAt: new Date() }), true);
  assert.equal(isAiPaused({ aiPausedAt: null }), false);
  assert.equal(isAiPaused({}), false); // never silence every lead on a read without the column
});

test("echoBody: the owner's text verbatim; media gets a readable placeholder", () => {
  assert.equal(echoBody("  Kal 11 baje aa jaiye  ", "text"), "Kal 11 baje aa jaiye");
  assert.equal(echoBody(null, "image"), "[image sent from your WhatsApp app]");
  assert.equal(echoBody("", "audio"), "[audio sent from your WhatsApp app]");
  assert.equal(echoBody(null, ""), "[message sent from your WhatsApp app]");
});

test("[source] markHumanTakeover is org-scoped, records ONE takeover, and cancels follow-ups", () => {
  const s = code("src/core/leads/humanTakeover.ts");
  assert.match(s, /where: \{ id: leadId, orgId, aiPausedAt: null \}/, "set only if not already paused, scoped by orgId");
  assert.match(s, /type: "HUMAN_TAKEOVER"/);
  assert.match(s, /followUpStep\.updateMany\(\{\s*where: \{ orgId, leadId, sentAt: null, cancelledAt: null \}/);
  assert.match(s, /reason: "human_takeover"/);
  assert.match(s, /where: \{ id: leadId, orgId, aiPausedAt: \{ not: null \} \}/, "resume is org-scoped too");
  assert.match(s, /type: "AI_RESUMED"/);
});

test("[source] an echo is never treated as an inbound message", () => {
  const route = code("src/app/api/replies/whatsapp/route.ts");
  const echoBranch = route.indexOf('change.field === "smb_message_echoes"');
  const msgBranch  = route.indexOf('change.field !== "messages"');
  assert.ok(echoBranch > 0 && msgBranch > echoBranch, "echoes are handled before, and apart from, messages");
  const branch = route.slice(echoBranch, msgBranch);
  assert.ok(branch.includes("handleOwnerEcho("), "echoes go to handleOwnerEcho");
  assert.ok(!branch.includes("handleInboundMessage("), "never to the inbound handler (owner command / screener / opt-out)");
  assert.ok(branch.includes("waEchoSchema.safeParse(item)"), "each echo parsed on its own — one bad echo drops nothing else");
  assert.match(branch, /continue;\s*\}\s*if \($/, "the echo branch ends in `continue` — it never falls through into the messages loop");
  assert.match(route, /to:\s+z\.string\(\)/, "`to` (the customer) is required — it is what makes it an echo");
});

test("[source] handleOwnerEcho fails closed, never creates a lead, dedups, then pauses the AI", () => {
  const s = code("src/core/leads/handleOwnerEcho.ts");
  assert.match(s, /if \(!tenant\) \{[\s\S]{0,300}?return;/, "unknown business number → ignored");
  assert.match(s, /findLeadByPhone\(echo\.toPhone, tenant\.id\)/, "lead looked up inside the resolved tenant only");
  assert.match(s, /if \(!lead\) \{[\s\S]{0,300}?return;/, "a recipient who is not a lead → ignored");
  for (const banned of ["ingestLead", "addOptOut", "isStopMessage", "SCREEN_INBOUND", "PROCESS_OWNER_CMD"]) {
    assert.ok(!s.includes(banned), `an echo must never reach ${banned}`);
  }
  assert.match(s, /path: \["channelMessageId"\], equals: echo\.providerMessageId/, "redelivery recorded once");
  assert.match(s, /source: "owner_app"/);
  assert.match(s, /direction:\s+"OUTBOUND"/);
  const save  = s.indexOf("db.message.create(");
  const pause = s.indexOf('markHumanTakeover({ orgId: lead.orgId, leadId: lead.id, via: "whatsapp_app" })');
  assert.ok(save > 0 && pause > save, "the message is saved, then the AI paused");
});

test("[wiring] the pause is enforced before any AI work or reminder", () => {
  const q = code("src/core/pipeline/qualifyLead.ts");
  const gate = q.indexOf("if (isAiPaused(lead))");
  assert.ok(gate > 0, "qualifyLead checks the pause");
  for (const later of ["getLeadUsage(", "confirmAppointment(", "classifyLead(", "alertSalesperson(", "maybeSendConversationReply(lead"]) {
    const at = q.indexOf(later);
    assert.ok(at > gate, `${later} must come after the pause check (no Claude spend on a paused lead)`);
  }
  assert.match(code("src/core/pipeline/sendFollowUp.ts"), /\|\| isAiPaused\(lead\)/, "no reminder on a paused lead");
  const n = code("src/core/pipeline/nudgeOwner.ts");
  assert.ok(n.indexOf("if (isAiPaused(lead))") > 0 &&
            n.indexOf("if (isAiPaused(lead))") < n.indexOf("sendWhatsAppOwnerAlert("),
            "nudges stop before re-pinging the owner");
});

test("[wiring] every human reply path pauses the AI, and resume uses the same org check", () => {
  const actions = code("src/app/(dashboard)/leads/[leadId]/actions.ts");
  assert.ok(actions.includes('markHumanTakeover({ orgId, leadId, via: "dashboard" })'), "dashboard reply pauses");
  assert.match(actions, /export async function resumeAiOnLead[\s\S]{0,300}?resolveLeadOrg\(targetOrgId\)[\s\S]{0,100}?resumeAi\(\{ orgId, leadId, by: "dashboard" \}\)/,
    "resume goes through resolveLeadOrg — the returned orgId, never the input");
  assert.ok(code("src/core/pipeline/processOwnerCommand.ts").includes('via: "owner_relay"'), "WhatsApp relay pauses");
  assert.ok(code("src/app/(dashboard)/leads/[leadId]/LeadDetail.tsx").includes("resumeAiOnLead(leadId, targetOrgId)"),
    "the lead page offers 'Let AI continue' on both the owner and agency views");
});

test("[source] the migration is additive — nothing dropped, nothing made NOT NULL", () => {
  const sql = src("prisma/migrations/20261030_add_human_takeover/migration.sql").replace(/--[^\n]*/g, "");
  assert.ok(!/\bDROP\b|NOT NULL|\bUPDATE\b|\bDELETE\b/i.test(sql), "additive only");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "aiPausedAt"\s+TIMESTAMP\(3\)/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "aiPausedReason" TEXT/);
  assert.match(sql, /ADD VALUE IF NOT EXISTS 'HUMAN_TAKEOVER'/);
  assert.match(sql, /ADD VALUE IF NOT EXISTS 'AI_RESUMED'/);
});
