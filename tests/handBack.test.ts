/**
 * The owner must never be stuck with a paused lead.
 *
 * After a human takeover the AI is silent on that lead. Four things make sure the
 * owner never has to keep opening the website, and the customer is never left
 * waiting forever:
 *   1A  the lead lists badge it ("You're handling" / "Customer waiting")
 *   1B  the owner is told on WhatsApp the AI paused, and how to resume
 *   1C  "ai on" on WhatsApp hands it back
 *   1D  the safety net: customer waits handBackMinutes unanswered → AI resumes
 *   1E  the daily summary leads with "N leads waiting for your reply"
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { customerWaitingSince } from "../src/core/leads/humanTakeover";
import { buildTakeoverNotice } from "../src/core/leads/takeoverMessages";
import { parseCommand } from "../src/core/pipeline/processOwnerCommand";
import { resolveNudgeConfig, DEFAULT_NUDGE } from "../src/core/org/nudgeConfig";
import { buildWhatsAppBody, buildEmailBody } from "../src/core/pipeline/sendWarmDigest";
import { withPausedLeads } from "../src/db/repositories/leadRepo";

const code = (p: string) =>
  readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
const at = (min: number) => new Date(Date.UTC(2026, 9, 30, 10, min));
const IN  = (min: number) => ({ direction: "INBOUND",  sentAt: at(min) });
const OUT = (min: number) => ({ direction: "OUTBOUND", sentAt: at(min) });

// ── Who is waiting ───────────────────────────────────────────────────────────

test("customerWaitingSince: the start of the customer's unanswered run, or null", () => {
  assert.equal(customerWaitingSince([]), null);
  assert.equal(customerWaitingSince([IN(0), OUT(1)]), null, "we replied last — nobody waiting");
  assert.deepEqual(customerWaitingSince([OUT(0), IN(5)]), at(5));
  assert.deepEqual(customerWaitingSince([OUT(0), IN(5), IN(7), IN(9)]), at(5), "a burst waits from its FIRST message");
  assert.deepEqual(customerWaitingSince([IN(0), OUT(2), IN(10)]), at(10), "an owner reply resets the wait");
});

// ── 1C: "ai on" ──────────────────────────────────────────────────────────────

test("parseCommand: 'ai on' and its forms hand the lead back to the AI", () => {
  for (const t of ["ai on", "AI ON", "Ai on.", "ai chalu", "ai continue", "resume", "resume ai", "let ai continue", "bot on"]) {
    assert.equal(parseCommand(t).kind, "RESUME_AI", t);
  }
});

test("parseCommand: a sentence that merely starts with 'ai on' is still relayed to the customer", () => {
  for (const t of ["ai on site kal milte hain", "aaj ai on hai kya", "resume pe kaam kal"]) {
    assert.equal(parseCommand(t).kind, "RELAY", t);
  }
  // The existing grammar is untouched.
  assert.equal(parseCommand("won").kind, "STATUS");
  assert.equal(parseCommand("wo bhai kal aa jao").kind, "RELAY");
  assert.equal(parseCommand("cancel").kind, "CANCEL");
});

// ── 1B: the pause notice ─────────────────────────────────────────────────────

test("buildTakeoverNotice tells the owner what happened and exactly how to undo it", () => {
  const s = buildTakeoverNotice("Rahul", 30);
  assert.match(s, /AI paused for \*Rahul\*/);
  assert.match(s, /Reply \*ai on\*/);
  assert.match(s, /within 30 min, the AI will take over again/);
  assert.ok(!buildTakeoverNotice("Rahul", 0).includes("take over again"), "no promise of a hand-back that is switched off");
  assert.match(buildTakeoverNotice(null, 30), /this lead/);
});

// ── 1D: the safety-net setting ───────────────────────────────────────────────

test("handBackMinutes: 30 by default, 0 means never, otherwise 5 min to 24 h", () => {
  assert.equal(DEFAULT_NUDGE.handBackMinutes, 30);
  assert.equal(resolveNudgeConfig(null).handBackMinutes, 30);
  assert.equal(resolveNudgeConfig({ nudge: {} }).handBackMinutes, 30);
  assert.equal(resolveNudgeConfig({ nudge: { handBackMinutes: 0 } }).handBackMinutes, 0);
  assert.equal(resolveNudgeConfig({ nudge: { handBackMinutes: 2 } }).handBackMinutes, 5);
  assert.equal(resolveNudgeConfig({ nudge: { handBackMinutes: 99_999 } }).handBackMinutes, 1440);
  assert.equal(resolveNudgeConfig({ nudge: { handBackMinutes: "x" } }).handBackMinutes, 30);
  // Independent of reminders: switching reminders off must not strand customers.
  assert.equal(resolveNudgeConfig({ nudge: { enabled: false } }).handBackMinutes, 30);
});

test("[wiring] the safety net: scheduled when a customer writes to a paused lead, resumes only when due", () => {
  const q = code("src/core/pipeline/qualifyLead.ts");
  const pause = q.indexOf("if (isAiPaused(lead))");
  const sched = q.indexOf("scheduleHandBackCheck(leadId, waitingSince");
  const ret   = q.indexOf("return;", pause);
  assert.ok(pause > 0 && sched > pause && sched < ret, "scheduled inside the paused branch, before it returns");

  const h = code("src/core/pipeline/handBack.ts");
  assert.match(h, /if \(!lead \|\| !isAiPaused\(lead\)\) return;/, "a lead already handed back is left alone");
  assert.match(h, /if \(!since\) return;/, "the owner answered — nothing to do");
  assert.match(h, /if \(waitedMs < handBackMinutes \* 60_000\) return;/, "never early");
  assert.match(h, /resumeAi\(\{ orgId: lead\.orgId, leadId, by: "auto_hand_back", waitedMinutes \}\)/);
  const resume = h.indexOf('by: "auto_hand_back"');
  assert.ok(h.indexOf("afterResume(lead.orgId, leadId)", resume) > resume, "then the AI answers the waiting customer (and reminders restart)");
  assert.ok(h.indexOf("notifyOwnerOfHandBack(lead, waitedMinutes)", resume) > resume, "and the owner is told");
});

test("[wiring] the owner side: notice on a phone takeover, 'ai on' before alert matching, jobs registered", () => {
  const echo = code("src/core/leads/handleOwnerEcho.ts");
  assert.match(echo, /if \(pausedNow\) \{[\s\S]{0,200}?JOB_NAMES\.TAKEOVER_NOTICE/, "notice only on the FIRST reply of a takeover");

  const cmd = code("src/core/pipeline/processOwnerCommand.ts");
  const resume  = cmd.indexOf('parseCommand(command).kind === "RESUME_AI"');
  const noLead  = cmd.indexOf("if (!leadId) {");
  assert.ok(resume > 0 && resume < noLead, "'ai on' is handled before the hot-alert lead matching");
  assert.ok(!/^import[^\n]*pipeline\/handBack/m.test(readFileSync("src/core/pipeline/processOwnerCommand.ts", "utf8")),
    "no static import of the queue-backed module — parseCommand stays importable by pure tests");

  const w = code("worker/index.ts");
  assert.ok(w.includes("JOB_NAMES.TAKEOVER_NOTICE") && w.includes("sendTakeoverNotice("));
  assert.ok(w.includes("JOB_NAMES.HAND_BACK_CHECK") && w.includes("handBackCheck("));

  // The owner is only ever messaged on their own number, never the business number.
  assert.ok(code("src/core/pipeline/handBack.ts").includes("resolveOwnerAlertPhone("));
  assert.ok(!code("src/core/pipeline/handBack.ts").includes("resolveOwnerWhatsappNumber("));
});

test("[source] reminders restart on resume only for an unhandled HOT lead, after a WhatsApp alert, never twice", () => {
  const h = code("src/core/pipeline/handBack.ts");
  const fn = h.slice(h.indexOf("export async function restartNudgesIfHot"), h.indexOf("export async function afterResume"));
  assert.match(fn, /lead\.score !== "HOT" \|\| HANDLED_STATUSES\.has\(lead\.status\) \|\| isAiPaused\(lead\)/,
    "HOT, not called/won/lost, and really resumed");
  assert.match(fn, /if \(!cfg\.enabled\) return false;/, "the owner's 'reminders off' is respected");
  assert.match(fn, /type: "ALERTED", meta: \{ path: \["via"\], equals: "whatsapp" \}/, "same rule as the first chain");
  assert.match(fn, /FROM pgboss\.job[\s\S]{0,200}?data->>'leadId' = \$\{leadId\}/, "looks for a reminder already queued");
  const check = fn.indexOf("FROM pgboss.job");
  const send  = fn.indexOf("boss.send(");
  assert.ok(check > 0 && send > check, "checks the queue BEFORE starting a chain — no double reminders");
  assert.match(fn, /JOB_NAMES\.NUDGE_OWNER,\s*\{ leadId, attempt: 1 \}/);
  assert.match(fn, /where:\s+\{ id: leadId, orgId \}/, "org-scoped");
});

test("[wiring] every resume path runs afterResume — dashboard, 'ai on', and the safety net", () => {
  assert.ok(code("src/app/(dashboard)/leads/[leadId]/actions.ts").includes("afterResume(orgId, leadId)"));
  assert.ok(code("src/core/pipeline/processOwnerCommand.ts").includes("afterResume(orgId, target.id)"));
  assert.ok(code("src/core/pipeline/handBack.ts").includes("await afterResume(lead.orgId, leadId)"));
  // afterResume never lets a reminder failure undo or fail the resume.
  const h = code("src/core/pipeline/handBack.ts");
  const ar = h.slice(h.indexOf("export async function afterResume"), h.indexOf("export async function handBackCheck"));
  assert.equal((ar.match(/\.catch\(/g) ?? []).length, 2, "both parts are best-effort");
});

// ── 1A: the lists ────────────────────────────────────────────────────────────

test("[wiring] both lead lists badge taken-over leads and offer a 'waiting' filter", () => {
  assert.match(code("src/db/repositories/leadRepo.ts"), /aiPausedAt: true/);
  const owner = code("src/app/(dashboard)/leads/page.tsx");
  assert.ok(owner.includes("getWaitingSince(orgId,"), "owner list, org-scoped");
  assert.ok(owner.includes('searchParams?.view === "yours"') && owner.includes("<TakeoverBadge"));
  const agency = code("src/app/(dashboard)/agency/client/[orgId]/leads/page.tsx");
  assert.ok(agency.includes("getWaitingSince(clientOrgId,"), "agency list uses the VERIFIED client id");
  assert.ok(agency.includes("<TakeoverBadge"));
});

test("withPausedLeads: a paused lead older than the newest 100 still reaches the list, once", () => {
  const newest = Array.from({ length: 100 }, (_, i) => ({ id: `new_${i}` }));
  const paused = [{ id: "new_5" }, { id: "old_paused" }]; // one overlaps, one is older than the page
  const merged = withPausedLeads(newest, paused);
  assert.equal(merged.length, 101, "the old paused lead is added, the overlapping one is not duplicated");
  assert.ok(merged.some((l) => l.id === "old_paused"));
  assert.deepEqual(merged.slice(0, 100), newest, "the newest page is kept as-is, in order");
});

test("[wiring] both lists merge in every paused lead, org-scoped, before computing who is waiting", () => {
  const repo = code("src/db/repositories/leadRepo.ts");
  assert.match(repo, /findPaused: \(orgId: string\) =>\s*db\.lead\.findMany\(\{\s*where:\s+\{ orgId, aiPausedAt: \{ not: null \} \}/);
  for (const [file, id] of [
    ["src/app/(dashboard)/leads/page.tsx", "orgId"],
    ["src/app/(dashboard)/agency/client/[orgId]/leads/page.tsx", "clientOrgId"],
  ] as const) {
    const s = code(file);
    assert.ok(s.includes(`leadRepo.findPaused(${id})`), `${file} loads paused leads for the verified org`);
    assert.ok(s.indexOf("withPausedLeads(newest, paused)") < s.indexOf("getWaitingSince("), `${file} merges before badging`);
  }
});

// ── 1E: the daily summary ────────────────────────────────────────────────────

test("daily summary: leads waiting on the owner come first; it can go out with no warm leads", () => {
  const leads = [{ id: "l1", name: "Asha", phone: "919800000001" }];
  const both = buildWhatsAppBody(leads, 1, "https://velolead.in", 2);
  assert.ok(both.indexOf("2 leads") < both.indexOf("1 warm lead"), "waiting line first");
  assert.match(both, /\/leads\?view=yours/);

  const onlyWaiting = buildWhatsAppBody([], 0, "https://velolead.in", 1);
  assert.match(onlyWaiting, /1 lead\*/);
  assert.ok(!onlyWaiting.includes("warm lead"), "no empty warm section");

  assert.ok(!buildWhatsAppBody(leads, 1, "https://velolead.in").includes("wait kar rahe"), "unchanged when nothing waits");

  const email = buildEmailBody([], 0, "https://velolead.in/agency/client/c1/leads", 3);
  assert.match(email, /3 leads are waiting for your reply/);
  assert.match(email, /https:\/\/velolead\.in\/agency\/client\/c1\/leads\?view=yours/, "agency link opens the client's filtered list");
});

test("[wiring] the summary sweep includes orgs whose only news is a lead waiting on the owner", () => {
  const d = code("src/core/pipeline/sendWarmDigest.ts");
  assert.match(d, /groupBy\(\{\s*by:\s*\["orgId"\],\s*where: \{ aiPausedAt: \{ not: null \} \}/);
  assert.match(d, /if \(total === 0 && waitingOnYou === 0\)/);
  assert.match(d, /listed\[0\]\?\.id \?\? waitingIds\[0\]/, "no crash on a summary with zero warm leads");
});

test("[wiring] the setting is saved and shown on both settings pages", () => {
  assert.match(code("src/app/(dashboard)/settings/nudges/actions.ts"), /handBackMinutes: z\.number\(\)\.int\(\)\.min\(0\)\.max\(1440\)/);
  assert.match(code("src/app/(dashboard)/settings/nudges/page.tsx"), /handBackMinutes: c\.handBackMinutes/);
  assert.match(code("src/app/(dashboard)/agency/client/[orgId]/settings/page.tsx"), /handBackMinutes: nudge\.handBackMinutes/);
});
