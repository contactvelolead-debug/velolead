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

  const dashLayout = src("../src/app/(dashboard)/layout.tsx");
  assert.match(dashLayout, /const isClientView = pathname\.startsWith\("\/agency\/client\/"\);/);
  assert.match(dashLayout, /const notice = isClientView \? null : setup\.notice;/);
  assert.equal(
    /\{setup\.notice &&/.test(dashLayout), false,
    "the banner must render the suppressed value, not the raw notice",
  );
});
