/**
 * An agency adds a client with just a name, and then has to be told what else
 * that client needs. Before this, the client view said "No leads yet" and showed
 * the AGENCY's own setup banner — so "WhatsApp isn't connected yet" appeared on a
 * page that was not about the agency's WhatsApp, and nothing named the things the
 * AI actually needs (what the business does, its questions, its prices).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getClientSetupChecklist } from "@/core/org/clientSetupChecklist";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const reader = (org: unknown, offerings = 0, sources = 0) => ({
  organization: { findUnique: async () => org },
  offering:     { count: async () => offerings },
  leadSource:   { count: async () => sources },
}) as never;

test("a brand-new client is missing everything, and each item says why", async () => {
  const { items, missing } = await getClientSetupChecklist("org_1", reader({ config: null, whatsappAccount: null }));
  assert.equal(missing, items.length, "nothing is configured yet");
  assert.equal(items.every((i) => i.why.length > 0), true, "every item explains what it costs to skip");
  for (const key of ["whatsapp", "owner", "description", "topics", "offerings", "source"]) {
    assert.ok(items.some((i) => i.key === key), `the checklist must cover ${key}`);
  }
});

test("a fully configured client has nothing left, so the card disappears", async () => {
  const { missing } = await getClientSetupChecklist(
    "org_1",
    reader(
      {
        whatsappAccount: { id: "wa_1" },
        config: {
          ownerWhatsappNumber: "919876543210",
          business: { description: "Modular kitchens in Pune", qualifyingTopics: ["budget", "size"] },
        },
      },
      3, // offerings
      1, // active lead source
    ),
  );
  assert.equal(missing, 0);
});

test("blank strings and empty lists do not count as configured", async () => {
  const { missing } = await getClientSetupChecklist(
    "org_1",
    reader({
      whatsappAccount: null,
      config: { ownerWhatsappNumber: "   ", business: { description: "  ", qualifyingTopics: [] } },
    }),
  );
  assert.equal(missing, 6);
});

test("every client tab shows the checklist, and the agency's own banner is hidden there", () => {
  const clientLayout = src("../src/app/(dashboard)/agency/client/[orgId]/layout.tsx");
  assert.match(clientLayout, /<ClientSetupCard orgId=\{params\.orgId\} name=\{clientOrg\.name\} \/>/);

  // The suppression MUST live in a client component. The dashboard layout is
  // shared by /agency and /agency/client/…, so deciding it from the server
  // pathname was right on a fresh load and wrong on every click: the cached
  // layout kept the pathname it first rendered under, and "View →" carried the
  // agency's own "WhatsApp isn't connected yet" onto the client page.
  const dashLayout = src("../src/app/(dashboard)/layout.tsx");
  assert.match(dashLayout, /hideOnClientView: true,/, "the agency's own notice is flagged");
  assert.equal(
    /const isClientView = pathname\.startsWith/.test(dashLayout), false,
    "a cached layout's pathname cannot decide this",
  );

  const bar = src("../src/app/(dashboard)/NoticeBar.tsx");
  assert.match(bar, /^"use client";/);
  assert.match(bar, /const pathname = usePathname\(\);/);
  assert.match(bar, /pathname\.startsWith\("\/agency\/client\/"\)/);
  assert.match(bar, /n\.hideOnClientView && isClientView/, "only the flagged notice is suppressed");
});

/**
 * The bottom of the client Settings tab offered one raw webhook URL and the line
 * "Point their website form or Zapier here." The org's OWN copy of that same URL
 * is labelled "Advanced — for developers only" on /sources/website, and that page
 * also hands over the two-line embed snippet. The agency got the developer half
 * and not the half most of their clients need.
 */
test("an agency is given the website snippet, not just the developer endpoint", () => {
  const page = src("../src/app/(dashboard)/agency/client/[orgId]/settings/page.tsx");

  assert.match(page, /const widgetDiv\s+= `<div data-velolead-form><\/div>`;/);
  assert.match(page, /const widgetScript = `<script src="\$\{env\.NEXT_PUBLIC_APP_URL\}\/api\/widget\/\$\{org\.ingestKey\}"><\/script>`;/);
  assert.match(page, /<CopyField value=\{widgetDiv\} display=\{widgetDiv\} \/>/);
  assert.match(page, /<CopyField value=\{widgetScript\} display=\{widgetScript\} \/>/);

  // The raw endpoint stays available, but folded away and named for who it is for.
  const details = page.slice(page.indexOf("<details"), page.indexOf("</details>"));
  assert.ok(details.includes("<CopyField value={webhookUrl}"), "the raw URL belongs inside the details block");
  assert.match(details, /needs a technical person/);
});

test("the agency cards do not name a credential the reader has never heard of", () => {
  const page = src("../src/app/(dashboard)/agency/client/[orgId]/settings/page.tsx");
  for (const jargon of ["ingest key", "lead intake URL", "It authenticates"]) {
    assert.equal(page.includes(jargon), false, `"${jargon}" is our word, not the reader's`);
  }
  // Rotating breaks live links, so the consequence has to be on the button's card.
  assert.match(page, /Only do this if you have to/);
  assert.match(page, /their leads stop arriving/);
});

/**
 * Email, Google Ads and IndiaMART each have an "enable" action that inserts a
 * LeadSource row. The website form only has a snippet to paste, so its row was
 * never created: leads arrived with sourceId null, and "Connect a lead source"
 * on the checklist could never tick. For an agency's client — which has no
 * /sources page at all — the setup card said "needs 1 more thing" for ever.
 */
test("the first website lead registers the website-form source, without risking the lead", () => {
  const route = src("../src/app/api/webhooks/inbound/[ingestKey]/route.ts");

  assert.match(route, /let source = await db\.leadSource\.findFirst/, "look first");
  assert.match(route, /if \(!source\) \{/);
  assert.match(route, /data:\s+\{ orgId: org\.id, name: "Website form", type: "WEBSITE_FORM", config: \{\} \}/);

  // Two first leads at once collide on the (orgId, type) partial unique index.
  // The loser must re-read, not fail.
  const block = route.slice(route.indexOf("if (!source) {"), route.indexOf("// 3. Parse body"));
  assert.match(block, /catch \(err\) \{/);
  assert.match(block, /where:\s+\{ orgId: org\.id, type: "WEBSITE_FORM" \}/);
  assert.equal(/throw err/.test(block), false, "registering a source must never cost the lead");

  // And it has to happen BEFORE the lead is ingested, so the lead is attributed.
  assert.ok(route.indexOf("if (!source) {") < route.indexOf("await ingestLead(parsed)"));
});

test("the checklist says how the lead-source item gets ticked", () => {
  const checklist = src("../src/core/org/clientSetupChecklist.ts");
  assert.match(checklist, /ticks itself when the first lead arrives/);
});
