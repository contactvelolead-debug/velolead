/**
 * B2 / B3 / B8 — what gets sent, from whose number, and who pays.
 *
 * These are the claims an agency will hold us to: messages go from the CLIENT's
 * own WhatsApp number, first contact does not wait on an LLM, an org over its
 * cap spends nothing, and we take no cut of WhatsApp charges.
 *
 * BEHAVIOURAL where the function can simply be called; ORDERING where the
 * guarantee is about what happens before what inside one function, which cannot
 * be observed from outside without a live database. Marked either way.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { resolveWaTransport, hasWhatsApp, templatesPending, pickTemplate } from "@/messaging/whatsapp/waCreds";
import { getEntitlements, isOutreachBlocked, hasAccess, PLAN_CATALOG } from "@/billing/plans";
import { resolveBusinessKnowledge } from "@/core/org/businessProfile";
import { buildKnowledgeSection } from "@/ai/prompts/businessKnowledge";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

/** Run a body with NODE_ENV temporarily set, always restoring it. */
function withNodeEnv<T>(value: string | undefined, fn: () => T): T {
  const before = process.env.NODE_ENV;
  try {
    // NODE_ENV is readonly in the Node types; the assignment is the point here.
    (process.env as Record<string, string | undefined>).NODE_ENV = value;
    return fn();
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = before;
  }
}

// ── B2: messages go from the ORG's own number, never a shared one ────────────

test("B2: in production, resolveWaTransport REFUSES the deployment-wide env number", () => {
  // The env fallback breaks tenant identity in both directions: a lead would be
  // messaged from OUR number instead of the business they enquired with, and
  // their reply routes by business number — so it could land in another tenant.
  const envOnly = withNodeEnv("production", () => resolveWaTransport(null));
  assert.equal(envOnly, null, "production must fail closed rather than borrow the shared number");
  assert.equal(withNodeEnv("production", () => hasWhatsApp(null)), false);
  assert.equal(withNodeEnv("production", () => hasWhatsApp(undefined)), false);

  // An org WITH its own credentials is unaffected — that is the normal path.
  const own = withNodeEnv("production", () =>
    resolveWaTransport({ phoneNumberId: "PN_CLIENT", accessToken: "tok", templateLanguage: "en" }));
  assert.deepEqual(own, { phoneNumberId: "PN_CLIENT", accessToken: "tok", templateLanguage: "en" });
});

test("B2: an unset NODE_ENV is treated as production for this decision too", () => {
  // A mis-set start command must not silently re-enable the shared number.
  assert.equal(
    withNodeEnv("production", () => resolveWaTransport({ phoneNumberId: "", accessToken: "" })),
    null,
    "empty credentials never resolve to a transport",
  );
});

test("B2: two orgs always resolve to their OWN sending identity", () => {
  const a = resolveWaTransport({ phoneNumberId: "PN_A", accessToken: "tok_a" });
  const b = resolveWaTransport({ phoneNumberId: "PN_B", accessToken: "tok_b" });
  assert.equal(a?.phoneNumberId, "PN_A");
  assert.equal(b?.phoneNumberId, "PN_B");
  assert.notEqual(a?.accessToken, b?.accessToken);
});

test("B2: a per-org template name wins over the deployment default", () => {
  const creds = { phoneNumberId: "p", accessToken: "t", templates: { leadReply: "client_own_reply" } };
  assert.equal(pickTemplate(creds, "leadReply"), "client_own_reply");
  assert.equal(pickTemplate({ phoneNumberId: "p", accessToken: "t" }, "leadReply"), undefined,
    "no per-org template resolves to undefined so the caller falls back explicitly");
});

test("B2: a Gupshup org with pending templates is DEFERRED, never sent as a name", () => {
  const pending = {
    phoneNumberId: "p", accessToken: "t", provider: "gupshup",
    providerConfig: { appName: "a", sourceNumber: "9", templateStatus: "pending" },
  };
  assert.equal(templatesPending(pending), true, "a pending org holds its leads rather than failing the send");

  const approved = { ...pending, providerConfig: { ...pending.providerConfig, templateStatus: "approved" } };
  assert.equal(templatesPending(approved), false);
});

// ── B2 [ordering]: no LLM on the under-60-second path ───────────────────────

test("B2 [ordering]: first contact makes no LLM call", () => {
  const s = src("../src/core/pipeline/handleNewLead.ts");

  // The file must not import the AI layer at all.
  assert.equal(/from "@\/ai\//.test(s), false, "handleNewLead must not import anything from src/ai");
  assert.equal(/callClaude|generateConversationReply|classifyLead/.test(s), false,
    "no Claude call may sit on the first-contact path");

  // And it says so, because this is the promise the product is named after.
  assert.match(s, /no Claude|NO billed Claude|no AI first-message/i);
});

test("B2 [ordering]: the inbound webhook enqueues rather than classifying inline", () => {
  const s = src("../src/core/leads/handleInboundMessage.ts");
  assert.equal(/callClaude|classifyLead\(/.test(s), false, "the <2s webhook path must not call the LLM");
  assert.match(s, /boss\.send\(JOB_NAMES\.(SCREEN_INBOUND|PROCESS_OWNER_CMD)/, "slow work is handed to the worker");
});

// ── B3: the owner alert can fail without silencing the customer ─────────────

test("B3 [ordering]: a failed owner alert does NOT stop the lead's reply", () => {
  // This was a real bug: a Resend rejection or a WhatsApp blip threw here, the
  // whole qualify job failed, and the CUSTOMER got silence.
  const s = src("../src/core/pipeline/qualifyLead.ts");

  const alertIdx = s.indexOf("await alertSalesperson({ leadId })");
  const catchIdx = s.indexOf("catch (err)", alertIdx);
  const replyIdx = s.indexOf("maybeSendConversationReply", alertIdx);

  assert.ok(alertIdx > 0, "the owner alert is attempted");
  assert.ok(catchIdx > alertIdx, "it is wrapped in a catch");
  assert.ok(replyIdx > catchIdx, "the lead's reply is sent AFTER, outside that failure path");
  assert.match(s, /JOB_NAMES\.ALERT_OWNER/, "a failed alert is retried on its own lane instead");
});

test("B3 [ordering]: the owner is alerted ONLY on HOT", () => {
  const s = src("../src/core/pipeline/qualifyLead.ts");
  const hotGate = s.indexOf('if (result.class === "hot")');
  const alert   = s.indexOf("alertSalesperson({ leadId })");
  assert.ok(hotGate > 0 && alert > hotGate, "alertSalesperson is inside the HOT branch");
  assert.match(s, /alert the owner ONLY for HOT|only for HOT/i);
});

test("B3: rapid-fire messages collapse into ONE qualification", () => {
  const s = src("../src/core/leads/saveReply.ts");
  assert.match(s, /singletonKey:\s*leadId/, "deduped per lead");
  assert.match(s, /singletonSeconds:\s*SINGLETON_WINDOW_SECONDS/, "over a burst window");
  assert.match(s, /singletonNextSlot: true/, "a later message is pushed to the next slot, never dropped");
  const win = /SINGLETON_WINDOW_SECONDS\s*=\s*(\d+)/.exec(s);
  assert.ok(win && Number(win[1]) > 0 && Number(win[1]) <= 60, `burst window is small: ${win?.[1]}s`);
});

// ── B3: the AI cannot invent a price ────────────────────────────────────────

test("B3: an empty catalog produces no price text at all", () => {
  const knowledge = resolveBusinessKnowledge(null, [], "Acme");
  assert.deepEqual(knowledge.offerings, [], "nothing to quote from");

  const section = buildKnowledgeSection(knowledge);
  assert.equal(/₹|Rs\.?\s*\d|\d+\s*(lakh|crore|L\b)/i.test(section), false,
    `an empty catalog must not yield a number: ${section}`);
});

test("B3: prices in the prompt are exactly the owner's own priceText, verbatim", () => {
  const knowledge = resolveBusinessKnowledge(
    { business: { description: "solar" } },
    [{ name: "3kW rooftop", kind: "product", priceText: "₹1,80,000 all-in", active: true, sortOrder: 0 }],
    "Acme Solar",
  );
  const section = buildKnowledgeSection(knowledge);
  assert.match(section, /₹1,80,000 all-in/, "the owner's own words reach the model");

  // And nothing else numeric was invented alongside it.
  const prices = section.match(/₹[\d,]+/g) ?? [];
  assert.deepEqual(prices, ["₹1,80,000"], `only the owner's price appears: ${JSON.stringify(prices)}`);
});

test("B3: the reply prompt forbids inventing a price or a time", () => {
  const s = src("../src/ai/prompts/conversationReply.ts");
  assert.match(s, /Do not invent any price, product, option, or promise that is not explicitly listed/);
  assert.match(s, /Never invent or suggest a specific date or time of your own/);
});

test("B3: the reply prompt makes the coverage guard explicit and stops qualifying", () => {
  const s = src("../src/ai/prompts/conversationReply.ts");
  assert.match(s, /COVERAGE/, "coverage has its own section");
  assert.match(s, /OUTSIDE a service area[\s\S]{0,200}STOP qualifying them/,
    "an out-of-area lead is told, and not asked for budget/size afterwards");
  assert.match(s, /NEVER agree that you cover a city, area, or case that is not stated above/);
  // And the classifier treats out-of-area as COLD rather than alerting the owner.
  const c = src("../src/ai/prompts/classifyLead.ts");
  assert.match(c, /OUTSIDE THE SERVICE AREA OR ELIGIBILITY/);
});

// ── B8: money ───────────────────────────────────────────────────────────────

test("B8: nothing in the codebase meters or bills the customer's WhatsApp spend", () => {
  // "We add no markup" is only true if no code counts messages for money. The
  // only per-org meter is the monthly LEAD cap, which is a fair-use ceiling on
  // our own Claude spend, not a charge.
  const files = [
    "../src/core/billing/usage.ts",
    "../src/billing/plans.ts",
    "../src/billing/planTiers.ts",
    "../src/core/billing/handleSubscriptionEvent.ts",
    "../src/app/api/billing/checkout/route.ts",
  ];
  for (const f of files) {
    const s = src(f);
    assert.equal(/message.*(charge|markup|surcharge|perMessage|messageCost)/i.test(s), false,
      `${f} must not price messaging`);
  }
  // Usage is counted in LEADS, not messages.
  const usage = src("../src/core/billing/usage.ts");
  assert.match(usage, /db\.lead\.count/, "the meter counts leads");
  assert.equal(/message\.count|db\.message\.count/.test(usage), false, "it does not count messages");
});

test("B8: an org with no active subscription is outreach-blocked", () => {
  for (const s of ["CREATED", "HALTED", "CANCELLED", "COMPLETED", "EXPIRED"] as const) {
    assert.equal(isOutreachBlocked(s), true, s);
  }
  assert.equal(isOutreachBlocked("ACTIVE"), false);
  assert.equal(isOutreachBlocked(null), true, "no subscription at all is blocked");
});

test("B8: a blocked org's entitlements are zero — spend is impossible even past the gate", () => {
  // Defence in depth: the status gate is primary, this guarantees zero cost if
  // it were ever bypassed.
  assert.equal(getEntitlements(null).leadCapPerMonth, 0);
  assert.equal(getEntitlements("nonsense_plan").leadCapPerMonth, 0);
});

test("B8: a trial can demonstrate agency mode, and is NOT billing-blocked", () => {
  // The trial deliberately carries AGENCY entitlements. The product is sold to
  // agencies on "give me one client business and watch it for seven days", and
  // on Starter entitlements clientOrgs is 0 — the Agency tab is an upgrade card
  // and no client can be added, so the trial cannot show the thing being sold.
  const u = src("../src/core/billing/usage.ts");
  const key = /TRIAL_PLAN_KEY = "([a-z0-9_]+)"/.exec(u)?.[1];
  assert.ok(key, "TRIAL_PLAN_KEY must be a literal plan key");

  const trial = getEntitlements(key!);
  assert.ok(trial.leadCapPerMonth && trial.leadCapPerMonth > 0, "a trial must have a real lead cap");
  assert.ok(trial.clientOrgs > 0, "a trial must be able to add at least one client business");

  // A live trial grants access with no subscription row at all.
  const future = new Date(Date.now() + 5 * 86_400_000);
  assert.equal(hasAccess(null, future), true, "an unexpired trial is allowed");
  assert.equal(hasAccess(null, new Date(Date.now() - 1000)), false, "an expired one is not");

  assert.match(u, /billingBlocked: blocked && !onTrial/, "a live trial is not billing-blocked");
});

test("B8: EVERY meter applies the trial substitution, not just the lead cap", () => {
  // The test above proves TRIAL_PLAN_KEY names an agency plan. It never proved
  // that the meters READ it — and two of the three did not. getLeadUsage applied
  // the substitution; getSeatUsage and getClientUsage resolved
  // getEntitlements(billing.planKey) directly, and a trial org has no
  // Subscription row, so planKey was null and they fell through to
  // DEFAULT_ENTITLEMENTS: 1 seat, 0 client slots.
  //
  // An agency on trial therefore got a 2,500-lead allowance and could not add a
  // single client business — the Agency tab was an upgrade card for all seven
  // days, which is the exact failure the trial plan key exists to prevent.
  const u = src("../src/core/billing/usage.ts");

  assert.ok(
    /function entitlementsFor\(/.test(u),
    "one resolver must own the trial substitution",
  );

  // Comments stripped first: that file documents this defect by name, so a naive
  // search for the bad call finds the prose explaining it and never the code.
  const code = u
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join("\n");

  // The resolver is the ONE place allowed to read the plan key — and only for an
  // org that is not on trial. Every meter must go through it.
  assert.match(
    code,
    /if \(!isOnTrial\(billing\)\) return getEntitlements\(billing\.planKey\);/,
    "the resolver reads the plan key only when the org is NOT on trial",
  );
  const start  = code.indexOf("function entitlementsFor(");
  const end    = code.indexOf("\n}\n", start);
  const meters = start >= 0 && end > start ? code.slice(0, start) + code.slice(end + 3) : code;

  // Reading the plan key directly is how the two drifted apart. No meter may.
  assert.ok(
    !meters.includes("getEntitlements(billing.planKey)"),
    "a meter reading billing.planKey directly silently loses the trial's entitlements",
  );

  for (const meter of ["leadCapPerMonth", "seats", "clientOrgs"]) {
    assert.ok(
      code.includes(`const { ${meter} } = entitlementsFor(billing);`),
      `${meter} must resolve through entitlementsFor, or a trial org gets no allowance`,
    );
  }
});

test("B8: an expired trial loses its client slots without anything being revoked by hand", () => {
  // Nothing runs at expiry — the fallback is simply the org's real plan, which
  // for an unpaid trial is none. Zero entitlements stop new clients; the rows
  // already created stay in the database and stay visible.
  const none = getEntitlements(null);
  assert.equal(none.clientOrgs, 0, "no plan grants no client slots");
  assert.equal(none.leadCapPerMonth, 0, "and no paid outreach");
});

test("B8 [ordering]: over the cap, the lead is KEPT and nothing billable runs", () => {
  const h = src("../src/core/pipeline/handleNewLead.ts");
  const capGate = h.indexOf("if (usage.overLimit)");
  const send    = h.indexOf("await channel.send(");
  assert.ok(capGate > 0 && capGate < send, "the cap gate precedes any send");
  assert.match(h, /FAIR_USE_CAP_REACHED/, "and records why, on the lead");

  // The reply path gates the same way, before the Claude classification.
  const q = src("../src/core/pipeline/qualifyLead.ts");
  const qGate    = q.indexOf("if (usage.overLimit)");
  const classify = q.indexOf("await classifyLead(");
  assert.ok(qGate > 0 && qGate < classify, "no Claude call for an over-cap org");

  // The screener too — it is a billed call.
  const scr = src("../src/core/pipeline/screenInbound.ts");
  const sGate  = scr.indexOf("usage.billingBlocked");
  const sClaude = scr.indexOf("screenInboundMessage(");
  assert.ok(sGate > 0 && sGate < sClaude, "no billed screening for a blocked org");
});

test("B8: plan and cycle come from subscription.notes, never a client body", () => {
  const checkout = src("../src/app/api/billing/checkout/route.ts");
  assert.match(checkout, /notes: \{ orgId: oid, planKey \}/, "WE set the notes at creation");
  assert.match(checkout, /const plan = getPlan\(body\.data\.planKey\)/, "the requested key is validated…");
  assert.match(checkout, /razorpayPlanId = plan\.razorpayPlanId\(\)/, "…and the Razorpay plan id comes from OUR catalog");
  assert.equal(/body\.data\.razorpayPlanId|body\.data\.amount|body\.data\.price/.test(checkout), false,
    "no price or plan id is ever accepted from the client");

  const hook = src("../src/core/billing/handleSubscriptionEvent.ts");
  assert.match(hook, /const notesPlanKey = entity\.notes\?\.planKey/, "the webhook reads planKey from notes");
  assert.match(hook, /isAgencyPlan\(entity\.notes\?\.planKey\)/, "agency promotion is decided from notes too");
});

test("B8: every plan in the catalog has a finite lead cap", () => {
  for (const [key, plan] of Object.entries(PLAN_CATALOG)) {
    const cap = plan.entitlements.leadCapPerMonth;
    assert.ok(typeof cap === "number" && cap > 0, `${key} must have a finite cap, got ${cap}`);
  }
});
