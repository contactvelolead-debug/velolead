/**
 * Dev utility — delete all leads (and their child rows) for ONE org, so your
 * dashboard is clean for a demo. Pre-launch only. Keeps the org, its sources,
 * settings, and subscription — just wipes leads/conversations/messages/events.
 *
 * Run:  npx tsx --env-file=.env.local scripts/cleanTestLeads.ts
 *
 * Change ORG_ID below to the org you want to clean (find it in the URL/DB, or it
 * is logged when you run this). The default is your current "VELOLEAD's Business".
 */
import { db } from "@/db/prisma";

const ORG_ID = "cmq0nexqc00014ye62zrthxrn"; // ← your org; change if needed

async function main() {
  const before = await db.lead.count({ where: { orgId: ORG_ID } });
  console.log(`Org ${ORG_ID} — leads before: ${before}`);
  if (before === 0) { console.log("Nothing to delete."); await db.$disconnect(); return; }

  // Children first (foreign-key order), all scoped to this one org.
  const m = await db.message.deleteMany({ where: { orgId: ORG_ID } });
  const c = await db.conversation.deleteMany({ where: { orgId: ORG_ID } });
  const f = await db.followUpStep.deleteMany({ where: { orgId: ORG_ID } });
  const e = await db.event.deleteMany({ where: { orgId: ORG_ID } });
  const l = await db.lead.deleteMany({ where: { orgId: ORG_ID } });

  console.log("Deleted:", { messages: m.count, conversations: c.count, followUpSteps: f.count, events: e.count, leads: l.count });
  console.log("Kept: org, sources, settings, subscription, users.");
  await db.$disconnect();
}
main().catch((err) => { console.error(err); process.exit(1); });
