import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

async function main() {
  const org = await db.organization.upsert({
    where:  { id: "test-org-001" },
    update: { language: "HINGLISH" },     // keep ingestKey stable on re-runs
    create: { id: "test-org-001", name: "Test Organization", language: "HINGLISH" },
  });

  console.log(`
Test org ready
  id:         ${org.id}
  language:   ${org.language}
  ingestKey:  ${org.ingestKey}

Webhook URL: ${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}/api/webhooks/inbound/${org.ingestKey}

Simulate a lead:
  INGEST_KEY=${org.ingestKey} npx tsx scripts/simulateLead.ts
`);
}

main()


  .catch(console.error)
  .finally(() => db.$disconnect());
