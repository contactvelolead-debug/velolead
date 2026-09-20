/**
 * ONE COMMAND that checks the LIVE product end to end, so testing is not a
 * hunt through the dashboard and the database.
 *
 *   npm run smoke                                  # read-only: is production healthy?
 *   npm run smoke -- lead --phone +919876543210 --yes
 *                                                  # push a REAL lead through the live
 *                                                  # pipeline and print its timeline
 *   npm run smoke -- watch --phone +919876543210   # follow that lead's events live
 *                                                  # (reply on WhatsApp and watch)
 *
 * Options: --org <orgId|email>   pick the business (needed when you have several)
 *          --base <url>          check a different deployment (default: NEXT_PUBLIC_APP_URL)
 *          --minutes <n>         how long `watch` follows (default 10)
 *
 * `check` only reads. `lead` WRITES a real lead and sends a real WhatsApp
 * template from the connected number — it costs money and needs --yes.
 *
 * Everything reuses the real product code (getOrgSetupStatus, getLeadUsage, the
 * live endpoints), so a pass here means the same thing the app means.
 */
import { db } from "@/db/prisma";
import { env } from "@/lib/env";
import { getOrgSetupStatus } from "@/core/org/setupStatus";
import { getLeadUsage } from "@/core/billing/usage";
import { getRazorpay, isRazorpayConfigured } from "@/lib/razorpay";
import { TIERS } from "@/billing/planTiers";
import { TRIAL_SLOTS, trialSlotsLeft } from "@/core/billing/trialOffer";

const args = process.argv.slice(2);
// Which deployment to check. NEXT_PUBLIC_APP_URL is the source of truth (it is what
// customer-facing links are built from), with --base for a one-off against another host.
const baseArg = args.includes("--base") ? args[args.indexOf("--base") + 1] : undefined;
const BASE = (baseArg ?? env.NEXT_PUBLIC_APP_URL).replace(/\/+$/, "");
const mode = (args[0] && !args[0].startsWith("--") ? args[0] : "check") as "check" | "lead" | "watch";
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const has = (name: string) => args.includes(`--${name}`);

const ok   = (m: string) => console.log(`  ✅ ${m}`);
const bad  = (m: string) => { failures++; console.log(`  ❌ ${m}`); };
const warn = (m: string) => console.log(`  ⚠️  ${m}`);
const head = (m: string) => console.log(`\n── ${m} ${"─".repeat(Math.max(0, 60 - m.length))}`);
let failures = 0;

const mask = (s: string) => `${s.slice(0, 8)}…`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function hit(path: string, init?: RequestInit): Promise<{ status: number; body: string }> {
  try {
    const r = await fetch(`${BASE}${path}`, { ...init, signal: AbortSignal.timeout(90_000) });
    return { status: r.status, body: (await r.text()).slice(0, 300) };
  } catch (e) {
    return { status: 0, body: e instanceof Error ? e.message : String(e) };
  }
}

// ── 1. Is the live site up, and is the worker actually alive? ────────────────
async function checkLive(): Promise<void> {
  head("Live site");
  const health = await hit("/api/health");
  health.status === 200 ? ok(`app + database up (${BASE})`) : bad(`/api/health returned ${health.status}`);

  const worker = await hit("/api/health/worker");
  if (worker.status === 200) ok("worker alive (heartbeat fresh)");
  else bad(`worker is NOT running — /api/health/worker ${worker.status}. No lead will be answered until it is. Run: npm run worker`);

  for (const p of ["/", "/about", "/terms", "/privacy", "/refund", "/shipping", "/contact"]) {
    const r = await hit(p);
    r.status === 200 ? ok(`${p} loads`) : bad(`${p} returned ${r.status} — Razorpay checks these`);
  }
}

// ── 2. The doors that must stay shut ─────────────────────────────────────────
async function checkSecurity(): Promise<void> {
  head("Security (an unknown caller must be refused)");
  const fakeKey = crypto.randomUUID();

  const gs = await hit(`/api/webhooks/gupshup/${fakeKey}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  });
  gs.status === 401 && gs.body.includes("Invalid callback URL")
    ? ok("Gupshup webhook rejects an unsigned callback URL")
    : bad(`Gupshup webhook answered ${gs.status} ${gs.body} — expected 401 Invalid callback URL`);

  const gsPath = await hit(`/api/webhooks/gupshup/${fakeKey}/${"0".repeat(40)}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  });
  gsPath.status === 401 && gsPath.body.includes("Invalid callback URL")
    ? ok("Gupshup callback URL (token in path) rejects a forged token")
    : bad(`Gupshup path-form webhook answered ${gsPath.status} ${gsPath.body} — expected 401 Invalid callback URL`);

  const inbound = await hit(`/api/webhooks/inbound/${fakeKey}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "smoke", phone: "+919999999999" }),
  });
  inbound.status === 401 ? ok("website-form webhook rejects an unknown ingest key") : bad(`inbound webhook answered ${inbound.status}`);

  const rzp = await hit("/api/webhooks/razorpay", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  });
  rzp.status === 401 ? ok("Razorpay webhook rejects an unsigned payload") : bad(`Razorpay webhook answered ${rzp.status}`);

  const checkout = await hit("/api/billing/checkout", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ planKey: "agency3_monthly" }),
  });
  checkout.status === 401 ? ok("checkout refuses a signed-out caller") : bad(`checkout answered ${checkout.status}`);
}

// ── 3. Razorpay: do the live plans match what the app charges? ───────────────
async function checkBilling(): Promise<void> {
  head("Razorpay");
  if (!isRazorpayConfigured()) { warn("no Razorpay keys in this env file — skipping (the live site has its own)"); return; }

  const rzp = getRazorpay() as unknown as {
    plans: { all: (o: { count: number }) => Promise<{ items: Array<{ id: string; period: string; interval: number; item: { name: string; amount: number; currency: string } }> }> };
  };
  const live = await rzp.plans.all({ count: 50 });

  for (const t of TIERS) {
    const wanted = `Velolead ${t.name} (Monthly)`;
    const p = live.items.find((x) => x.item?.name === wanted);
    if (!p) { warn(`no live plan named "${wanted}" — that tier shows "Talk to us" (fine until you sell it)`); continue; }
    const good = p.item.amount === t.monthly * 100 && p.item.currency === "INR" && p.period === "monthly" && p.interval === 1;
    good
      ? ok(`${t.name}: ₹${t.monthly}/month — matches the code (${p.id})`)
      : bad(`${t.name}: Razorpay says ₹${p.item.amount / 100} ${p.item.currency} every ${p.interval} ${p.period} — the code charges ₹${t.monthly}/month`);
  }
}

// ── 4. Each business: can it actually answer a lead right now? ───────────────
async function checkOrgs(): Promise<void> {
  head("Businesses in the database");
  console.log(`  free trial places left: ${await trialSlotsLeft()} of ${TRIAL_SLOTS}`);
  const orgs = await db.organization.findMany({
    select: {
      id: true, name: true, type: true, ingestKey: true, agencyId: true,
      whatsappAccount: { select: { provider: true, status: true } },
      users: { select: { email: true, role: true } },
      _count: { select: { leads: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  for (const o of orgs) {
    const [setup, usage] = await Promise.all([getOrgSetupStatus(o.id), getLeadUsage(o.id)]);
    console.log(`\n  ${o.name}  (${o.type}${o.agencyId ? ", client" : ""})  leads=${o._count.leads}  key=${mask(o.ingestKey)}`);
    if (o.users.length) console.log(`    login: ${o.users.map((u) => `${u.email} [${u.role}]`).join(", ")}`);
    else console.log("    login: none (agency-managed client)");

    o.whatsappAccount
      ? ok(`WhatsApp connected (${o.whatsappAccount.provider}, ${o.whatsappAccount.status})`)
      : warn("WhatsApp not connected — leads are saved but never messaged");

    if (usage.billingBlocked) warn(`billing blocked (${usage.status ?? "no plan"}) — outreach is paused, leads still saved`);
    else ok(`can spend: ${usage.used}/${usage.cap ?? "?"} leads used this month`);

    if (setup.trial) console.log(`    trial: ${setup.trial.daysLeft} day(s) left`);
    if (setup.notice) warn(`${setup.notice.title} — ${setup.notice.body}`);
  }
}

// ── 5. Anything stuck or failing in the last week ────────────────────────────
async function checkPipeline(): Promise<void> {
  head("Pipeline health (last 7 days)");
  const weekAgo = new Date(Date.now() - 7 * 864e5);

  const stuck = await db.lead.findMany({
    where: { createdAt: { gte: weekAgo, lte: new Date(Date.now() - 10 * 60_000) }, firstResponseAt: null },
    select: { id: true, phone: true, createdAt: true, orgId: true },
    take: 10,
  });
  stuck.length === 0
    ? ok("every lead older than 10 minutes got a first response")
    : bad(`${stuck.length} lead(s) never answered — e.g. ${stuck[0].id} from ${stuck[0].createdAt.toISOString().slice(0, 16)}`);

  const failed = await db.event.findMany({
    where: { type: "FAILED", createdAt: { gte: new Date(Date.now() - 864e5) } },
    select: { leadId: true, meta: true, createdAt: true },
    take: 5, orderBy: { createdAt: "desc" },
  });
  failed.length === 0
    ? ok("no FAILED events in the last 24h")
    : warn(`${failed.length} FAILED event(s) in 24h — latest: ${JSON.stringify(failed[0].meta)}`);

  const optOuts = await db.optOut.count();
  console.log(`  ${optOuts} phone number(s) opted out overall`);
}

// ── Picking which business to use ────────────────────────────────────────────
async function resolveOrg(): Promise<{ id: string; name: string; ingestKey: string }> {
  const want = flag("org");
  const orgs = await db.organization.findMany({
    select: { id: true, name: true, ingestKey: true, users: { select: { email: true } } },
    orderBy: { createdAt: "asc" },
  });
  const picked = want
    ? orgs.find((o) => o.id === want || o.users.some((u) => u.email.toLowerCase() === want.toLowerCase()))
    : orgs.length === 1 ? orgs[0] : undefined;

  if (!picked) {
    console.log("\nPick a business with --org <orgId|email>:");
    for (const o of orgs) console.log(`  ${o.id}  ${o.name}  ${o.users.map((u) => u.email).join(",") || "(no login)"}`);
    process.exit(1);
  }
  return picked;
}

// ── Event timeline: what the pipeline did, as it happens ─────────────────────
const STEP: Record<string, string> = {
  INGESTED:             "lead saved",
  JOB_QUEUED:           "queued for the worker",
  LEAD_ASSIGNED:        "routed to a rep",
  REACHABILITY_CHECKED: "phone number checked",
  RESPONSE_SENT:        "✅ WhatsApp sent to the lead",
  REPLY_RECEIVED:       "lead replied",
  CLASSIFIED:           "AI classified the lead",
  ALERTED:              "🔥 owner alerted",
  FOLLOW_UP_SCHEDULED:  "follow-ups scheduled",
  FOLLOW_UP_SENT:       "follow-up sent",
  FAILED:               "❌ step failed",
};

async function follow(leadId: string, minutes: number, until?: string): Promise<void> {
  const seen = new Set<string>();
  const deadline = Date.now() + minutes * 60_000;
  console.log(`\n  watching lead ${leadId} for ${minutes} min (Ctrl+C to stop)\n`);

  while (Date.now() < deadline) {
    const events = await db.event.findMany({
      where: { leadId }, select: { id: true, type: true, meta: true, createdAt: true }, orderBy: { createdAt: "asc" },
    });
    for (const e of events) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      const detail = e.type === "CLASSIFIED" || e.type === "FAILED" ? ` ${JSON.stringify(e.meta)}` : "";
      console.log(`  ${e.createdAt.toISOString().slice(11, 19)}  ${STEP[e.type] ?? e.type}${detail}`);
      if (until && e.type === until) return;
    }
    await sleep(3000);
  }
  console.log("\n  (window ended)");
}

// ── `lead`: push a real lead through the live pipeline ───────────────────────
async function sendLead(): Promise<void> {
  const phone = flag("phone");
  if (!phone) { console.log("Need --phone +919876543210 (a phone you can watch — ideally a second handset)"); process.exit(1); }
  if (!has("yes")) {
    console.log("\nThis creates a REAL lead and sends a REAL WhatsApp template from the connected number (it costs money).");
    console.log("Re-run with --yes to go ahead.");
    process.exit(1);
  }
  const org = await resolveOrg();
  head(`Sending a test lead into "${org.name}"`);

  const res = await hit(`/api/webhooks/inbound/${org.ingestKey}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Smoke Test", phone,
      message: "Smoke test — kitna hai? Site visit kab kar sakte hain?",
    }),
  });
  if (res.status !== 200) { bad(`the webhook answered ${res.status}: ${res.body}`); process.exit(1); }
  ok(`accepted by the live webhook: ${res.body}`);

  const leadId = (JSON.parse(res.body) as { leadId?: string }).leadId;
  if (!leadId) { bad("no leadId in the response"); process.exit(1); }

  await follow(leadId, 3, "RESPONSE_SENT");
  console.log(`\n  Now check ${phone}: the first WhatsApp should have arrived.`);
  console.log(`  Reply to it ("kal subah call kar lena") and run:`);
  console.log(`     npm run smoke -- watch --phone ${phone} --org ${org.id}`);
}

// ── `watch`: follow the newest lead for a phone number ───────────────────────
async function watchLead(): Promise<void> {
  const phone = flag("phone");
  if (!phone) { console.log("Need --phone +919876543210"); process.exit(1); }
  const org = await resolveOrg();
  const lead = await db.lead.findFirst({
    where: { orgId: org.id, phone: { contains: phone.replace(/^\+/, "").slice(-10) } },
    select: { id: true, name: true, score: true, status: true },
    orderBy: { createdAt: "desc" },
  });
  if (!lead) { console.log(`No lead with phone ${phone} in "${org.name}".`); process.exit(1); }
  head(`Watching "${lead.name ?? phone}" (${lead.status}${lead.score ? `, ${lead.score}` : ""})`);
  await follow(lead.id, Number(flag("minutes") ?? 10));
}

async function main(): Promise<void> {
  console.log(`Velolead smoke test — ${mode} — ${BASE}`);
  if (mode === "lead")  { await sendLead();  await db.$disconnect(); return; }
  if (mode === "watch") { await watchLead(); await db.$disconnect(); return; }

  await checkLive();
  await checkSecurity();
  await checkBilling();
  await checkOrgs();
  await checkPipeline();

  console.log(
    failures === 0
      ? "\n✅ Everything that can be checked from here is working.\n   Next: npm run smoke -- lead --phone +91XXXXXXXXXX --yes"
      : `\n❌ ${failures} check(s) failed — fix those before testing anything else.`,
  );
  await db.$disconnect();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error("smoke test crashed:", e instanceof Error ? e.message : e);
  await db.$disconnect();
  process.exit(1);
});
