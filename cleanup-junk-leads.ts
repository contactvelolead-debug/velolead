/**
 * ONE-OFF CLEANUP — removes leads that carry no way to contact anyone.
 *
 *   npx tsx --env-file=.env.local cleanup-junk-leads.ts          # show only
 *   npx tsx --env-file=.env.local cleanup-junk-leads.ts --yes    # actually delete
 *
 * WHY THESE EXIST
 * The Gupshup callback URL was pointed at /api/webhooks/inbound/:key — the
 * generic website-form endpoint — instead of /api/webhooks/gupshup/:key. That
 * endpoint accepts any JSON, so every Gupshup event (enqueued / sent / read /
 * failed) landed as a lead with no phone and no email, doubled because two
 * webhooks were registered. websiteFormSource now refuses such a body, so this
 * can only ever be a backlog, never an ongoing leak.
 *
 * WHAT IT WILL NOT TOUCH
 *   • any lead with a phone number
 *   • any lead with an email address
 *   • any lead that has a conversation attached — a real chat, however sparse
 * A lead has to fail ALL THREE to be considered junk. Run without --yes first
 * and read the numbers before letting it delete anything.
 */
import { db } from "@/db/prisma";

const JUNK = { phone: null, email: null, conversation: { is: null } } as const;

async function main() {
  const commit = process.argv.includes("--yes");

  const total       = await db.lead.count();
  const withContact = await db.lead.count({ where: { OR: [{ phone: { not: null } }, { email: { not: null } }] } });
  const withConvo   = await db.lead.count({ where: { phone: null, email: null, conversation: { isNot: null } } });

  const targets = await db.lead.findMany({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    where:  JUNK as any,
    select: { id: true, org: { select: { name: true } } },
  });
  const ids = targets.map((t) => t.id);

  const byOrg: Record<string, number> = {};
  for (const t of targets) {
    const k = t.org.name.trim();
    byOrg[k] = (byOrg[k] ?? 0) + 1;
  }

  console.log(`leads in the database   : ${total}`);
  console.log(`  with a phone or email : ${withContact}   ← kept`);
  console.log(`  with a conversation   : ${withConvo}   ← kept`);
  console.log(`  junk (none of those)  : ${ids.length}   ← ${commit ? "deleting" : "would delete"}`);
  for (const [org, n] of Object.entries(byOrg)) console.log(`      ${org}: ${n}`);

  if (!ids.length) {
    console.log("\nNothing to clean.");
    process.exit(0);
  }

  if (!commit) {
    console.log("\nDry run — nothing was deleted. Re-run with --yes to go ahead.");
    process.exit(0);
  }

  // Events, follow-ups and appointments reference Lead, so they go first — one
  // transaction, so a failure part-way leaves the database exactly as it was.
  const res = await db.$transaction(async (tx) => {
    const events       = await tx.event.deleteMany({ where: { leadId: { in: ids } } });
    const followUps    = await tx.followUpStep.deleteMany({ where: { leadId: { in: ids } } });
    const appointments = await tx.appointment.deleteMany({ where: { leadId: { in: ids } } });
    const leads        = await tx.lead.deleteMany({ where: { id: { in: ids } } });
    return { events: events.count, followUps: followUps.count, appointments: appointments.count, leads: leads.count };
  });

  console.log(`\nremoved  ${res.leads} leads, ${res.events} events, ${res.followUps} follow-up steps, ${res.appointments} appointments`);
  console.log(`leads remaining: ${await db.lead.count()}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(String(err));
  process.exit(1);
});
