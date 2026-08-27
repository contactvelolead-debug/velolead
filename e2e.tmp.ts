/* LIVE end-to-end probe: posts a Gupshup-shaped inbound message to the real
   webhook, then polls the database to see how far the pipeline got. */
import { db } from "@/db/prisma";

const BASE = "https://velolead-web.onrender.com";
const LEAD_PHONE = "918240854370";
const TEXT = "Hi, modular kitchen banwana hai. Kitna kharcha aayega?";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const IST = 5.5 * 3_600_000;
const t = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(11, 19);

async function main() {
  const org = await db.organization.findFirst({
    where:  { name: { contains: "SHARMA" } },
    select: { id: true, ingestKey: true, whatsappAccount: { select: { providerConfig: true } } },
  });
  if (!org) throw new Error("org not found");
  const appName = (org.whatsappAccount?.providerConfig as any)?.appName;
  const url = `${BASE}/api/webhooks/gupshup/${org.ingestKey}`;
  console.log("POST -> /api/webhooks/gupshup/<ingestKey>   (app:", appName + ")");

  const msgId = "wamid.E2E" + Date.now();
  const body = {
    app: appName,
    type: "message",
    payload: {
      id: msgId,
      source: LEAD_PHONE,
      type: "text",
      payload: { text: TEXT },
      sender: { phone: LEAD_PHONE, name: "Anurag" },
    },
  };

  const started = Date.now();
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  console.log(`HTTP ${res.status} in ${Date.now() - started}ms  ->`, (await res.text()).slice(0, 80));

  console.log("\npolling for pipeline progress (60s)…");
  let lastCount = -1;
  for (let i = 0; i < 20; i++) {
    await sleep(3000);
    const lead = await db.lead.findFirst({
      where:  { orgId: org.id, phone: { contains: "8240854370" } },
      orderBy: { createdAt: "desc" },
      select: { id: true, score: true, createdAt: true,
                events: { orderBy: { createdAt: "asc" }, select: { type: true, createdAt: true, meta: true } },
                conversation: { select: { messages: { orderBy: { sentAt: "asc" }, select: { direction: true, body: true, sentAt: true } } } } },
    });
    if (!lead) { console.log(`  ${i}: no lead yet`); continue; }
    const evs = lead.events.length + (lead.conversation?.messages.length ?? 0);
    if (evs !== lastCount) {
      lastCount = evs;
      console.log(`  [${t(new Date())}] score=${lead.score ?? "-"}  events=${lead.events.map(e => e.type).join(">")}`);
      for (const m of lead.conversation?.messages ?? []) {
        console.log(`      ${t(m.sentAt)} ${m.direction}: ${(m.body ?? "").replace(/\s+/g," ").slice(0, 90)}`);
      }
      const failed = lead.events.filter(e => e.type === "FAILED");
      for (const f of failed) console.log("      FAILED meta:", JSON.stringify(f.meta).slice(0, 160));
    }
  }
  process.exit(0);
}
main().catch((e) => { console.error(String(e)); process.exit(1); });
