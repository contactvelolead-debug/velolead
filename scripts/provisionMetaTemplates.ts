/**
 * Create Velolead's default templates on one org's Meta WhatsApp account and print
 * where each one stands. Run it again at any time: it never creates a duplicate.
 *
 * List the Meta-connected orgs:
 *   npx tsx --env-file=.env.local scripts/provisionMetaTemplates.ts
 * Create or re-check templates for one org:
 *   npx tsx --env-file=.env.local scripts/provisionMetaTemplates.ts <orgId>
 *
 * Writes only to that org's WhatsAppAccount row. Never prints a token.
 */
import { db } from "@/db/prisma";
import { beginMetaTemplateProvisioning, syncMetaTemplates } from "@/core/org/metaTemplateSync";

async function main() {
  const orgId = process.argv[2];

  if (!orgId) {
    const rows = await db.whatsAppAccount.findMany({
      where:  { provider: "meta_cloud" },
      select: { orgId: true, displayPhoneNumber: true, wabaId: true, org: { select: { name: true } } },
    });
    if (rows.length === 0) console.log("No Meta-connected orgs.");
    for (const r of rows) {
      console.log(`${r.orgId}  ${r.org.name}  number=${r.displayPhoneNumber ?? "?"}  waba=${r.wabaId ?? "MISSING"}`);
    }
    return;
  }

  // The queue is not needed here: the sync below runs straight away in this process.
  const begun = await beginMetaTemplateProvisioning(orgId, {
    db,
    ensure:  async () => { throw new Error("unused"); },
    decrypt: () => { throw new Error("unused"); },
    enqueue: async () => undefined,
  });
  if ("error" in begun) throw new Error(begun.error);

  const result = await syncMetaTemplates(orgId);
  if (!result) throw new Error("Org was not provisioned.");

  console.log(`Core templates (first contact waits on these): ${result.status}`);
  console.log(`Booking templates (only reminders wait on these): ${result.bookingStatus}`);
  for (const [name, status] of Object.entries(result.statuses)) console.log(`  ${name}: ${status}`);
  for (const [name, why] of Object.entries(result.failures)) console.log(`  ${name}: NOT CREATED: ${why}`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
