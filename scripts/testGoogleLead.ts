/**
 * End-to-end test for the Google Ads Lead Form webhook
 * (/api/webhooks/google/:ingestKey).
 *
 * Ensures the org has a GOOGLE_ADS LeadSource (creates one with a random
 * googleKey if absent — the same row the setup UI will manage), then asserts:
 *   1. POST with a WRONG google_key → 401, no lead
 *   2. POST with is_test: true      → 200, no lead created
 *   3. POST a real payload          → Lead created (providerLeadId = lead_id,
 *                                     phone +91-normalised, name/message mapped,
 *                                     INGESTED + JOB_QUEUED events)
 *   4. Same payload again           → deduped, still one row
 *
 * Usage (dev server must be running):
 *   npx tsx --env-file=.env.local scripts/testGoogleLead.ts
 */
import { randomBytes } from "crypto";
import { PrismaClient } from "@prisma/client";

const BASE_URL = process.env.APP_URL ?? "http://localhost:3000";
const db = new PrismaClient();

let failures = 0;
function check(ok: boolean, label: string, detail?: unknown) {
  console.log(`  ${ok ? "✓" : "✗"}  ${label}${ok ? "" : `  ↳ ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
}

function buildPayload(leadId: string, googleKey: string, isTest = false) {
  return {
    lead_id:     leadId,
    api_version: "1.0",
    form_id:     123456789,
    campaign_id: 987654321,
    gcl_id:      "gcl-test-abc",
    google_key:  googleKey,
    is_test:     isTest,
    user_column_data: [
      { column_id: "FULL_NAME",    column_name: "Full Name",   string_value: "Kavita Iyer" },
      { column_id: "PHONE_NUMBER", column_name: "User Phone",  string_value: "9876012345" },
      { column_id: "EMAIL",        column_name: "User Email",  string_value: "kavita.iyer@gmail.com" },
      { column_id: "POSTAL_CODE",  column_name: "Postal Code", string_value: "400053" },
      {
        column_name:  "Which property are you interested in?",
        string_value: "3BHK in Powai, budget 2.1 Cr",
      },
    ],
  };
}

async function post(ingestKey: string, payload: unknown) {
  const res = await fetch(`${BASE_URL}/api/webhooks/google/${ingestKey}`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(payload),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

async function main() {
  const org = await db.organization.findFirst({
    select: { id: true, name: true, ingestKey: true },
  });
  if (!org) {
    console.error("No organization in the DB — seed one first (npx prisma db seed).");
    process.exit(1);
  }

  // Ensure a GOOGLE_ADS source with a googleKey exists (what the setup UI will create)
  let source = await db.leadSource.findFirst({
    where:  { orgId: org.id, type: "GOOGLE_ADS" },
    select: { id: true, config: true },
  });
  if (!source) {
    source = await db.leadSource.create({
      data: {
        orgId:    org.id,
        name:     "Google Ads Lead Forms",
        type:     "GOOGLE_ADS",
        config:   { googleKey: randomBytes(16).toString("hex") },
        isActive: true,
      },
      select: { id: true, config: true },
    });
    console.log("\n(created a GOOGLE_ADS LeadSource for this org)");
  }
  const googleKey = (source.config as { googleKey?: string }).googleKey!;
  console.log(`\nTesting against org "${org.name}" (${org.id})\n`);

  const leadId = `gads-test-${Date.now()}`;

  // ── 1. Wrong key → 401, no lead ─────────────────────────────────────────────
  const wrong = await post(org.ingestKey, buildPayload(leadId, "wrong-key-123"));
  check(wrong.status === 401, `wrong google_key → 401 (got ${wrong.status})`, wrong.json);

  // ── 2. is_test → 200, no lead ───────────────────────────────────────────────
  const testLeadId = `${leadId}-testping`;
  const ping = await post(org.ingestKey, buildPayload(testLeadId, googleKey, true));
  check(ping.status === 200 && ping.json.test === true, `is_test ping → 200 ack (got ${ping.status})`, ping.json);
  const pingLead = await db.lead.findUnique({
    where: { orgId_providerLeadId: { orgId: org.id, providerLeadId: testLeadId } },
  });
  check(pingLead === null, "test ping created NO lead");

  // ── 3. Real payload → lead created ──────────────────────────────────────────
  const real = await post(org.ingestKey, buildPayload(leadId, googleKey));
  check(real.status === 200 && !!real.json.leadId && real.json.duplicate === false,
    "real payload → 200, lead created", real.json);

  const lead = await db.lead.findUnique({
    where:   { orgId_providerLeadId: { orgId: org.id, providerLeadId: leadId } },
    include: { events: { select: { type: true } } },
  });
  check(!!lead, "Lead row exists with providerLeadId = lead_id");
  if (lead) {
    check(lead.phone === "+919876012345", `phone normalised to +919876012345 (got ${lead.phone})`);
    check(lead.name === "Kavita Iyer", `name mapped from FULL_NAME (got ${lead.name})`);
    check(lead.email === "kavita.iyer@gmail.com", `email mapped (got ${lead.email})`);
    const raw = lead.rawPayload as { message?: string | null };
    check(!!raw?.message && /powai/i.test(raw.message) && /400053/.test(raw.message),
      "extra columns joined into rawPayload.message", raw?.message);
    const types = lead.events.map((e) => e.type);
    check(types.includes("INGESTED") && types.includes("JOB_QUEUED"),
      `INGESTED + JOB_QUEUED events written (events: ${types.join(", ")})`);
  }

  // ── 4. Replay → deduped ─────────────────────────────────────────────────────
  const replay = await post(org.ingestKey, buildPayload(leadId, googleKey));
  check(replay.json.duplicate === true && replay.json.leadId === real.json.leadId,
    "replay → deduped, same leadId", replay.json);
  const count = await db.lead.count({ where: { orgId: org.id, providerLeadId: leadId } });
  check(count === 1, `exactly 1 lead row for this lead_id (got ${count})`);

  console.log(failures === 0 ? "\nALL CHECKS PASSED\n" : `\n${failures} CHECK(S) FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main()
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => db.$disconnect());
