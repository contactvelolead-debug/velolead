/**
 * End-to-end test for the Email-to-Lead webhook (/api/webhooks/lead-email).
 *
 * Fires a 99acres-style forwarded lead email at the local endpoint and asserts:
 *   1. POST without the secret → 401 (fail closed)
 *   2. POST with the secret    → Lead row created with the right phone
 *                                (+ name/message when AI parsing succeeds)
 *                                and INGESTED + JOB_QUEUED events written
 *   3. Same POST again         → deduped via Message-ID (no second lead)
 *
 * Usage (dev server must be running):
 *   npx tsx --env-file=.env.local scripts/testLeadEmail.ts
 */
import { PrismaClient } from "@prisma/client";

const BASE_URL = process.env.APP_URL ?? "http://localhost:3000";
const SECRET   = process.env.INBOUND_REPLY_SECRET ?? "";
const ENDPOINT = `${BASE_URL}/api/webhooks/lead-email`;

const db = new PrismaClient();

let failures = 0;
function check(ok: boolean, label: string, detail?: unknown) {
  console.log(`  ${ok ? "✓" : "✗"}  ${label}${ok ? "" : `  ↳ ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
}

async function main() {
  if (!SECRET) {
    console.error("INBOUND_REPLY_SECRET is not set in .env.local — aborting.");
    process.exit(1);
  }

  const org = await db.organization.findFirst({
    select: { id: true, name: true, ingestKey: true },
  });
  if (!org) {
    console.error("No organization in the DB — seed one first (npx prisma db seed).");
    process.exit(1);
  }
  console.log(`\nTesting against org "${org.name}" (${org.id})\n`);

  const messageId = `<lead-email-test-${Date.now()}@99acres.com>`;
  const payload = {
    to:      `Velolead <leads-${org.ingestKey}@inbound.velolead.in>`,
    from:    "99acres <noreply@99acres.com>",
    subject: "Rohit Verma is interested in your property | 99acres.com",
    text: [
      "Dear Partner,",
      "",
      "You have received a new enquiry on your listing \"2BHK Apartment in Andheri West\".",
      "",
      "Buyer details:",
      "Name   : Rohit Verma",
      "Mobile : 98201 23456",
      "Email  : rohit.verma@gmail.com",
      "Message: Interested in the 2BHK in Andheri West. Budget around 1.4 Cr. Looking to move in 3 months, please share floor plan and call back.",
      "",
      "Regards,",
      "Team 99acres",
    ].join("\n"),
    headers: { "Message-ID": messageId },
  };

  // ── 1. No secret → 401 ──────────────────────────────────────────────────────
  const unauth = await fetch(ENDPOINT, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(payload),
  });
  check(unauth.status === 401, `no secret → 401 (got ${unauth.status})`);

  // ── 2. With secret → lead created ───────────────────────────────────────────
  const res1 = await fetch(`${ENDPOINT}?secret=${SECRET}`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(payload),
  });
  const json1 = (await res1.json()) as { received?: boolean; leadId?: string; duplicate?: boolean };
  check(res1.status === 200, `with secret → 200 (got ${res1.status})`, json1);
  check(!!json1.leadId && json1.duplicate === false, "lead created (not duplicate)", json1);

  const providerLeadId = messageId.replace(/^<|>$/g, "");
  const lead = await db.lead.findUnique({
    where:   { orgId_providerLeadId: { orgId: org.id, providerLeadId } },
    include: { events: { select: { type: true } } },
  });
  check(!!lead, "Lead row exists with providerLeadId = Message-ID");
  if (lead) {
    check(lead.phone === "+919820123456", `phone normalised to +919820123456 (got ${lead.phone})`);
    check(lead.email === "rohit.verma@gmail.com", `email extracted (got ${lead.email})`);
    // Name/message come from the AI pass; the regex fallback leaves them null.
    check(!!lead.name && /rohit/i.test(lead.name), `name extracted (got ${lead.name})`);
    const raw = lead.rawPayload as { message?: string | null };
    check(!!raw?.message && /1\.4|andheri/i.test(raw.message), "message captured in rawPayload", raw?.message);
    const types = lead.events.map((e) => e.type);
    check(types.includes("INGESTED"),   `INGESTED event written (events: ${types.join(", ")})`);
    check(types.includes("JOB_QUEUED"), "JOB_QUEUED event written");
  }

  // ── 3. Same email again → deduped ───────────────────────────────────────────
  const res2 = await fetch(`${ENDPOINT}?secret=${SECRET}`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(payload),
  });
  const json2 = (await res2.json()) as { leadId?: string; duplicate?: boolean };
  check(json2.duplicate === true && json2.leadId === json1.leadId, "re-POST → deduped, same leadId", json2);
  const count = await db.lead.count({ where: { orgId: org.id, providerLeadId } });
  check(count === 1, `exactly 1 lead row for this Message-ID (got ${count})`);

  console.log(failures === 0 ? "\nALL CHECKS PASSED\n" : `\n${failures} CHECK(S) FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main()
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => db.$disconnect());
