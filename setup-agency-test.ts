/**
 * ONE-OFF TEST SETUP — builds an AGENCY org with two CLIENT orgs so the agency
 * path can be exercised. Delete this file once you have run it.
 *
 *   npx tsx --env-file=.env.local setup-agency-test.ts          # build
 *   npx tsx --env-file=.env.local setup-agency-test.ts --undo   # tear down
 *
 * WHAT IT TOUCHES
 *   1. "VELOLEAD's Business"  →  type = AGENCY          (reversible)
 *   2. A Subscription row on that org, agency_monthly / ACTIVE.
 *      ⚠️ THIS IS FABRICATED BILLING STATE. It exists only because the
 *      client-slot gate is enforced server-side from the plan, and a trial maps
 *      to Starter (clientOrgs: 0) — so without it the "Add client" button in the
 *      UI returns 403 and the agency path cannot be tested at all. It carries the
 *      id "sub_local_test_agency" so it is obvious, and --undo removes it.
 *      If the org ALREADY has a subscription (it does — team_monthly), the script
 *      does NOT overwrite it blind: it stashes the original plan in org config
 *      first, changes only planKey/status, and --undo puts the original back.
 *      If you would rather not have a fake subscription in the database, run with
 *      --no-subscription: the two clients below are still created directly and the
 *      agency dashboard works — you just cannot ADD more clients from the UI.
 *   3. Two CLIENT orgs in DIFFERENT verticals (dental, solar) — deliberately not
 *      real estate, so the roll-up also proves the AI is vertical-agnostic.
 *
 * SHARMA MODULAR BUSSINESS is NOT touched. It stays your single-owner test org,
 * with its WhatsApp connection and business profile intact.
 */
import { db } from "@/db/prisma";

const AGENCY_MATCH = "VELOLEAD";
const FAKE_SUB_ID = "sub_local_test_agency";
/** Where the original plan is parked while the agency test runs. */
const BACKUP_KEY = "__agencyTestBackup";

const CLIENTS = [
  {
    name: "Raghav Dental Care",
    language: "HINGLISH" as const,
    business: {
      name: "Raghav Dental Care",
      description:
        "Hum Pune ke Baner mein dental clinic chalate hain — cleaning, root canal, braces aur implants.",
      qualifyingTopics: ["kya problem hai", "pehle kabhi treatment karaya hai", "kab aa sakte hain"],
      category: "dental clinic",
      priceDisclosure: true,
      faqs: [
        { q: "Weekend pe khule ho?", a: "Haan, Sunday 10 se 2 baje tak." },
        { q: "EMI ka option hai?", a: "Implants aur braces pe 6 mahine ki EMI available hai." },
      ],
      policies: "Appointment cancel karna ho toh 4 ghante pehle bata dein.",
    },
  },
  {
    name: "SunGrid Solar",
    language: "HINGLISH" as const,
    business: {
      name: "SunGrid Solar",
      description:
        "Hum Nashik aur aas-paas ghar ki chhat pe solar lagate hain — 3kW se 10kW tak, subsidy paperwork ke saath.",
      qualifyingTopics: ["mahine ka bijli bill kitna", "chhat kitni badi hai", "Nashik mein kaunsa area"],
      category: "solar installation",
      priceDisclosure: true,
      faqs: [
        { q: "Subsidy milti hai?", a: "Haan, government subsidy ka poora paperwork hum karte hain." },
        { q: "Kitne din lagte hain?", a: "Survey ke baad 2 se 3 hafte." },
      ],
      policies: "Panel pe 25 saal ki warranty, inverter pe 5 saal.",
    },
  },
];

async function build(withSubscription: boolean) {
  const agency = await db.organization.findFirst({ where: { name: { contains: AGENCY_MATCH } } });
  if (!agency) throw new Error(`No org matching "${AGENCY_MATCH}" — check the name and re-run.`);

  await db.organization.update({ where: { id: agency.id }, data: { type: "AGENCY" } });
  console.log(`✓ ${agency.name} → type AGENCY`);

  if (withSubscription) {
    const now = new Date();
    const periodEnd = new Date(now.getTime() + 30 * 24 * 3600_000);
    const existingSub = await db.subscription.findUnique({
      where:  { orgId: agency.id },
      select: { razorpaySubId: true, planKey: true, status: true },
    });

    if (!existingSub) {
      await db.subscription.create({
        data: {
          orgId:              agency.id,
          razorpaySubId:      FAKE_SUB_ID,
          planKey:            "agency_monthly",
          status:             "ACTIVE",
          currentPeriodStart: now,
          currentPeriodEnd:   periodEnd,
        },
      });
      console.log(`✓ subscription agency_monthly / ACTIVE  (${FAKE_SUB_ID} — fabricated, --undo deletes it)`);
    } else {
      // This org ALREADY has a subscription that something else wrote. Never
      // overwrite it blind: stash the original plan first so --undo can put it
      // back exactly as it was, and leave razorpaySubId alone so the row still
      // points at whatever Razorpay object created it.
      const orgRow = await db.organization.findUnique({ where: { id: agency.id }, select: { config: true } });
      const cfg = (orgRow?.config && typeof orgRow.config === "object" && !Array.isArray(orgRow.config)
        ? { ...(orgRow.config as Record<string, unknown>) }
        : {}) as Record<string, unknown>;

      if (!cfg[BACKUP_KEY]) {
        cfg[BACKUP_KEY] = { planKey: existingSub.planKey, status: existingSub.status };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await db.organization.update({ where: { id: agency.id }, data: { config: cfg as any } });
        console.log(`· stashed original subscription: ${existingSub.planKey} / ${existingSub.status}`);
      }

      await db.subscription.update({
        where: { orgId: agency.id },
        data:  { planKey: "agency_monthly", status: "ACTIVE", currentPeriodEnd: periodEnd },
      });
      console.log("✓ subscription switched to agency_monthly / ACTIVE  (--undo restores the original)");
    }
  } else {
    console.log("· skipped subscription (--no-subscription): the UI's Add-client button will 403");
  }

  for (const c of CLIENTS) {
    const existing = await db.organization.findFirst({ where: { name: c.name, agencyId: agency.id } });
    if (existing) {
      await db.organization.update({
        where: { id: existing.id },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        data:  { config: { business: c.business } as any },
      });
      console.log(`· client already existed, config refreshed: ${c.name}`);
      continue;
    }
    const created = await db.organization.create({
      data: {
        name:     c.name,
        language: c.language,
        type:     "CLIENT",
        agencyId: agency.id,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        config:   { business: c.business } as any,
      },
      select: { id: true, name: true },
    });
    console.log(`✓ client created: ${created.name}  (…${created.id.slice(-6)})`);
  }

  const after = await db.organization.findUnique({
    where:   { id: agency.id },
    include: {
      clients:      { select: { name: true, type: true } },
      subscription: { select: { planKey: true, status: true } },
    },
  });
  console.log(`\nAGENCY  ${after!.name}  ·  type ${after!.type}`);
  console.log(`PLAN    ${after!.subscription?.planKey ?? "(none)"} ${after!.subscription?.status ?? ""}`);
  console.log(`CLIENTS ${after!.clients.map((c) => c.name).join(", ") || "(none)"}`);
  console.log(`\nLog in as this org's admin to see /agency.`);
}

async function undo() {
  const agency = await db.organization.findFirst({ where: { name: { contains: AGENCY_MATCH } } });
  if (!agency) throw new Error(`No org matching "${AGENCY_MATCH}".`);

  // Only delete clients this script created, and only if they hold no leads —
  // never destroy data that a test actually produced.
  for (const c of CLIENTS) {
    const org = await db.organization.findFirst({
      where:  { name: c.name, agencyId: agency.id },
      select: { id: true, name: true, _count: { select: { leads: true } } },
    });
    if (!org) continue;
    if (org._count.leads > 0) {
      console.log(`· kept ${org.name} — it has ${org._count.leads} lead(s); delete it yourself if you mean to`);
      continue;
    }
    await db.organization.delete({ where: { id: org.id } });
    console.log(`✓ removed client: ${org.name}`);
  }

  const sub = await db.subscription.findUnique({ where: { orgId: agency.id }, select: { razorpaySubId: true } });
  const orgRow = await db.organization.findUnique({ where: { id: agency.id }, select: { config: true } });
  const cfg = (orgRow?.config && typeof orgRow.config === "object" && !Array.isArray(orgRow.config)
    ? { ...(orgRow.config as Record<string, unknown>) }
    : {}) as Record<string, unknown>;
  const backup = cfg[BACKUP_KEY] as { planKey?: string; status?: string } | undefined;

  if (sub?.razorpaySubId === FAKE_SUB_ID) {
    await db.subscription.delete({ where: { orgId: agency.id } });
    console.log("✓ removed the fabricated subscription");
  } else if (sub && backup?.planKey && backup?.status) {
    await db.subscription.update({
      where: { orgId: agency.id },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      data:  { planKey: backup.planKey, status: backup.status as any },
    });
    console.log(`✓ restored the original subscription: ${backup.planKey} / ${backup.status}`);
  } else if (sub) {
    console.log("· left the subscription alone — no stash found, so it was never changed by this script");
  }

  if (backup) {
    delete cfg[BACKUP_KEY];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db.organization.update({ where: { id: agency.id }, data: { config: cfg as any } });
  }

  const remaining = await db.organization.count({ where: { agencyId: agency.id } });
  if (remaining === 0) {
    await db.organization.update({ where: { id: agency.id }, data: { type: "STANDARD" } });
    console.log(`✓ ${agency.name} → type STANDARD`);
  } else {
    console.log(`· ${agency.name} stays AGENCY — ${remaining} client org(s) still under it`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--undo")) await undo();
  else await build(!args.includes("--no-subscription"));
  process.exit(0);
}

main().catch((err) => {
  console.error(String(err));
  process.exit(1);
});
