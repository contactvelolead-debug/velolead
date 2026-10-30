/**
 * Removing a client has to give the slot back — and stop the lead intake.
 *
 * A client slot is the agency pricing unit and nothing could ever free one, so a
 * churned client (or a duplicate made while testing — there were two identically
 * named ones on the founder's own account) held its slot for the life of the
 * account. Archiving is only half a feature if the archived org keeps its place
 * in the billing scope or keeps accepting leads on its ingest key: the agency
 * would go on paying for the slot and go on being billed for leads landing in an
 * account nobody can open.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ACTIVE_CLIENT, previewRemoveClient, removeClient } from "@/core/org/clientLifecycle";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("active means archivedAt is null, in one place", () => {
  assert.deepEqual({ ...ACTIVE_CLIENT }, { archivedAt: null });
});

test("a client that never captured anything is deleted outright", async () => {
  const deleted: string[] = [];
  const tx = {
    organization: {
      findUnique: async () => ({ name: "Duplicate Co" }),
      delete:     async () => { deleted.push("organization"); return {}; },
      update:     async () => { throw new Error("must not archive an empty client"); },
    },
    lead:            { count: async () => 0 },
    leadSource:      { count: async () => 0 },
    whatsAppAccount: { count: async () => 0 },
    event:      { deleteMany: async () => { deleted.push("event"); return { count: 0 }; } },
    offering:   { deleteMany: async () => { deleted.push("offering"); return { count: 0 }; } },
    optOut:     { deleteMany: async () => { deleted.push("optOut"); return { count: 0 }; } },
    invitation: { deleteMany: async () => { deleted.push("invitation"); return { count: 0 }; } },
  };

  const out = await removeClient("org_dup", tx as never);
  assert.deepEqual(out, { kind: "deleted", name: "Duplicate Co" });
  // Events carry a required orgId and can exist without any lead, so they must
  // go before the org row or the delete fails on a foreign key.
  assert.ok(deleted.indexOf("event") < deleted.indexOf("organization"));
});

test("a client with leads is archived, never deleted", async () => {
  let archivedWith: unknown = null;
  const tx = {
    organization: {
      findUnique: async () => ({ name: "Sharma Builders" }),
      update:     async (args: { data: unknown }) => { archivedWith = args.data; return {}; },
      delete:     async () => { throw new Error("a client with history must never be deleted"); },
    },
    lead:            { count: async () => 42 },
    leadSource:      { count: async () => 1 },
    whatsAppAccount: { count: async () => 1 },
    event: { deleteMany: async () => { throw new Error("nothing is deleted when archiving"); } },
  };

  const out = await removeClient("org_real", tx as never);
  assert.deepEqual(out, { kind: "archived", name: "Sharma Builders", leads: 42 });
  assert.ok((archivedWith as { archivedAt?: Date })?.archivedAt instanceof Date);
});

test("a WhatsApp number alone counts as history worth keeping", async () => {
  const reader = {
    lead:            { count: async () => 0 },
    leadSource:      { count: async () => 0 },
    whatsAppAccount: { count: async () => 1 },
  };
  const { hasHistory, leads } = await previewRemoveClient("org_x", reader as never);
  assert.equal(hasHistory, true, "a connected number is a real setup, not an empty shell");
  assert.equal(leads, 0);
});

test("every place that counts or resolves a client excludes archived ones", () => {
  const mustFilter: Array<[string, string]> = [
    // Slot allowance AND the pooled lead cap both come from the billing scope.
    ["../src/core/billing/billingScope.ts", "the billing scope"],
    // The list the agency sees, and the count inside the quota lock.
    ["../src/app/(dashboard)/agency/page.tsx", "the agency client list"],
    ["../src/app/api/agency/clients/route.ts", "the clients API"],
    // Opening an archived client by URL.
    ["../src/auth/requireAgencyAccess.ts", "agency page access"],
    // Writing to one. This was missed when archiving shipped: the page guard
    // refused an archived client but the write chokepoint did not, so a
    // hand-built request could still save its settings or reply in its name.
    ["../src/auth/requireManagedOrg.ts", "agency writes (settings, replies, CSV, removal)"],
    // Lead intake: each of these is a way a lead reaches an org.
    ["../src/app/api/webhooks/inbound/[ingestKey]/route.ts", "website/webhook intake"],
    ["../src/app/api/webhooks/google/[ingestKey]/route.ts", "Google Ads intake"],
    ["../src/sources/email/processLeadEmail.ts", "email-to-lead intake"],
    ["../src/sources/whatsapp/gupshupInbound.ts", "WhatsApp inbound"],
  ];

  for (const [rel, what] of mustFilter) {
    assert.match(src(rel), /ACTIVE_CLIENT/, `${what} must exclude archived clients`);
  }
});

test("removing a client is admin-only and cannot be aimed at your own agency", () => {
  const route = src("../src/app/api/agency/clients/route.ts");
  assert.match(route, /export async function DELETE/);
  assert.match(route, /requireManagedOrg\(clientOrgId\)/, "the agency→client link is re-proved server-side");
  assert.match(route, /AdminRequiredError/);
  // requireManagedOrg returns the CALLER's org when handed the caller's own id,
  // which would otherwise delete the agency account itself.
  assert.match(route, /if \(!managed \|\| orgId !== clientOrgId\)/);
});

/**
 * A business owner who only has one phone will put that number in BOTH fields:
 * the WhatsApp number their leads are messaged from, and the number their alerts
 * go to. WhatsApp will not deliver a message from a number to itself, so every
 * hot-lead alert, nudge and appointment confirmation fails, and the owner cannot
 * reply "won"/"lost" either — messaging yourself produces no inbound webhook.
 * Nothing downstream can detect it: the org looks fully configured and is deaf.
 */
test("the owner's alert number cannot be the business's own sending number", () => {
  const actions = readFileSync(
    new URL("../src/app/(dashboard)/settings/org/actions.ts", import.meta.url), "utf8",
  );

  // Both shapes a business number is stored in must be compared. The comparison
  // now lives in businessNumbersOf (ownerNotify.ts), shared with every owner send.
  const notify = readFileSync(new URL("../src/core/org/ownerNotify.ts", import.meta.url), "utf8");
  assert.match(actions, /displayPhoneNumber: true, providerConfig: true/);
  assert.match(notify, /wa\.displayPhoneNumber/);
  assert.match(notify, /typeof cfg\?\.sourceNumber === "string"/);
  assert.match(actions, /businessNumbersOf\(wa\)\.includes\(normalised\)/);
  assert.match(actions, /\?error=owner_is_business/);

  // Compared AFTER normalisation, or "+91 98765 43210" would slip past
  // "919876543210" and reintroduce the exact failure.
  const normalised = actions.indexOf("const normalised = normalizeWaNumber");
  const compare    = actions.indexOf("businessNumbersOf(wa).includes(normalised)");
  assert.ok(normalised > 0 && compare > normalised);
  assert.match(notify, /\.map\(\(n\) => normalizeWaNumber\(n \?\? ""\)\)/);
});

test("both settings pages explain that refusal instead of failing silently", () => {
  for (const rel of [
    "../src/app/(dashboard)/settings/org/page.tsx",
    "../src/app/(dashboard)/agency/client/[orgId]/settings/page.tsx",
  ]) {
    const page = readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.match(page, /owner_is_business/, `${rel} must surface the reason`);
    assert.match(page, /from a number to itself/, `${rel} must say why`);
  }
});
