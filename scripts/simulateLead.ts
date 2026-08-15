/**
 * Fires fake real-estate leads at the local inbound webhook.
 * Leads vary in quality so ranking + reachability are exercised.
 *
 * Get your ingest key first:  npx prisma db seed
 *
 * Usage:
 *   INGEST_KEY=<key> npx tsx scripts/simulateLead.ts
 *   INGEST_KEY=<key> npx tsx scripts/simulateLead.ts --count 5
 *   INGEST_KEY=<key> npx tsx scripts/simulateLead.ts --email you@inbox.com
 *   INGEST_KEY=<key> npx tsx scripts/simulateLead.ts --preset hot
 */

const BASE_URL   = process.env.APP_URL    ?? "http://localhost:3000";
const INGEST_KEY = process.env.INGEST_KEY ?? "";

// ── Lead presets — varying quality for a realistic demo ───────────────────────

const LEADS = {
  // Strong hot leads — valid mobile, specific ask, clear budget
  hot: [
    {
      name:    "Arjun Mehta",
      email:   "arjun.mehta@gmail.com",
      phone:   "+919876543210",
      message: "Interested in 2BHK in Gurgaon Sector 57. Budget 80-85 lakh. Need possession in 2 months, flexible on floor. Please call.",
    },
    {
      name:    "Deepika Singh",
      email:   "deepika.singh@gmail.com",
      phone:   "+918800112233",
      message: "Builder floor in Dwarka Sector 11, ground floor preferred. Budget 1.2 Cr. Ready to pay token this week.",
    },
  ],
  // Warm leads — interested but vague on budget or timeline
  warm: [
    {
      name:    "Priya Kapoor",
      email:   "priya.kapoor@gmail.com",
      phone:   "+918765432109",
      message: "Looking for 3BHK in Noida Extension or Greater Noida. Budget somewhere 60-80L. Sometime this year.",
    },
    {
      name:    "Sunita Joshi",
      email:   "sunita.joshi@rediffmail.com",
      phone:   "+917777888899",
      message: "2 ya 3BHK chahiye Whitefield area mein Bangalore. 50-60 lakh budget hai. Kab milenge?",
    },
    {
      name:    "Vijay Kumar",
      email:   "vijay.kumar@yahoo.com",
      phone:   "+917654321098",
      message: "4BHK villa in Gurgaon or Faridabad. Budget 2 Cr. End of quarter purchase target.",
    },
  ],
  // Low-quality / suspect leads — bad number or disposable email
  suspect: [
    {
      name:    "Rahul Test",
      email:   "rahul.test@gmail.com",
      phone:   "9999999999",           // fake — all same digit → SUSPECT
      message: "Just checking availability. 2BHK Delhi.",
    },
    {
      name:    "Temp User",
      email:   "anon@mailinator.com",  // disposable → SUSPECT
      phone:   "+919988776655",
      message: "Property inquiry, budget flexible.",
    },
  ],
  // No-intent cold lead
  cold: [
    {
      name:    "Aman Sharma",
      email:   "aman.sharma@gmail.com",
      phone:   "+916543210987",
      message: "Just browsing. No specific requirement right now.",
    },
  ],
} as const;

// All presets combined in demo order (hot first so ranking is visible)
const ALL_LEADS = [...LEADS.hot, ...LEADS.warm, ...LEADS.suspect, ...LEADS.cold];

type Preset = keyof typeof LEADS;

// ── fire ──────────────────────────────────────────────────────────────────────

interface FireResult {
  httpStatus: number;
  ok?:        boolean;
  leadId?:    string;
  duplicate?: boolean;
  error?:     unknown;
}

async function fireLead(lead: { name: string; email: string; phone: string; message: string }): Promise<FireResult> {
  const res = await fetch(`${BASE_URL}/api/webhooks/inbound/${INGEST_KEY}`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(lead), // orgId NOT in body — resolved from ingest key
  });
  const json = await res.json() as Omit<FireResult, "httpStatus">;
  return { httpStatus: res.status, ...json };
}

// ── main ──────────────────────────────────────────────────────────────────────

async function main() {
  if (!INGEST_KEY) {
    console.error("\n  ✗  INGEST_KEY is not set.");
    console.error("     Run `npx prisma db seed` to get yours, then:");
    console.error("     INGEST_KEY=<key> npx tsx scripts/simulateLead.ts\n");
    process.exit(1);
  }

  const args = process.argv.slice(2);

  // --preset hot|warm|suspect|cold  (fires just that group)
  const presetIdx = args.indexOf("--preset");
  const preset    = presetIdx !== -1 ? (args[presetIdx + 1] as Preset) : null;
  const pool      = preset && preset in LEADS ? [...LEADS[preset]] : ALL_LEADS;

  // --count N
  const countIdx = args.indexOf("--count");
  const count    = countIdx !== -1 ? parseInt(args[countIdx + 1] ?? "1", 10) : pool.length;

  // --email override (useful to receive the auto-reply in your actual inbox)
  const emailIdx      = args.indexOf("--email");
  const overrideEmail = emailIdx !== -1 ? args[emailIdx + 1] : null;

  console.log(`\nFiring ${count} lead(s) → ${BASE_URL}/api/webhooks/inbound/…\n`);

  for (let i = 0; i < count; i++) {
    const template = pool[i % pool.length];
    const lead     = overrideEmail ? { ...template, email: overrideEmail } : template;

    try {
      const result = await fireLead(lead);
      const icon   = result.ok ? "✓" : "✗";
      const dup    = result.duplicate ? " (duplicate)" : "";
      console.log(`  ${icon}  ${lead.name.padEnd(18)}  ${lead.phone.padEnd(16)}  leadId: ${result.leadId ?? "ERROR"}${dup}`);
      if (!result.ok) console.log(`       ↳ ${JSON.stringify(result.error)}`);
    } catch (err) {
      console.error(`  ✗  ${lead.name}: ${String(err)}`);
    }
  }

  console.log(`\n  View → ${BASE_URL}/leads\n`);
}

main().catch(console.error);
