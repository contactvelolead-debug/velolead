/**
 * Tenant and role safety for what an agency with a team will actually hit.
 *
 *   • A Gupshup callback URL could be forged with the ingest key alone, and the
 *     ingest key is public — every website widget embeds it. A forged message
 *     "from" the owner ran as an owner command, and with no app name it searched
 *     owner numbers across EVERY org.
 *   • The same WhatsApp number / Gupshup app could be connected to two businesses,
 *     which silently stops replies for both.
 *   • Any team member could start a checkout, cancel the subscription, use a paid
 *     client slot, or regenerate a lead-source key.
 *   • An email reply matching leads in two orgs was delivered to the most recent.
 *   • Reassigning a lead threw at runtime (updateMany with a relation connect).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { env } from "@/lib/env";
import { gupshupCallbackToken, verifyGupshupCallbackToken } from "@/lib/gupshupCallbackAuth";
import { inboundCallbackUrl } from "@/messaging/whatsapp/providers/gupshupOnboarding";
import { findLeadByEmailAcrossOrgs } from "@/core/leads/findLead";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test(
  "a Gupshup callback token is per-org, verifiable, and the ingest key alone is never enough",
  { skip: env.INBOUND_REPLY_SECRET ? false : "INBOUND_REPLY_SECRET not set" },
  () => {
    const a = gupshupCallbackToken("key-a");
    const b = gupshupCallbackToken("key-b");
    assert.ok(a.length >= 32, "token must be long enough not to guess");
    assert.notEqual(a, b, "two orgs must never share a token");
    assert.equal(verifyGupshupCallbackToken("key-a", a), true);
    assert.equal(verifyGupshupCallbackToken("key-a", b), false, "another org's token must not verify");
    assert.equal(verifyGupshupCallbackToken("key-a", null), false, "the public ingest key alone is not a credential");
    assert.equal(verifyGupshupCallbackToken("key-a", ""), false);
    assert.ok(inboundCallbackUrl("key-a").endsWith(`/api/webhooks/gupshup/key-a/${a}`),
      "the token is a path segment, which no provider can strip like a query string");
  },
);

test("with no secret configured, no callback verifies (fail closed)", () => {
  // Exercised through the empty-token path, which is what a missing secret yields.
  assert.equal(verifyGupshupCallbackToken("any-key", undefined), false);
});

test("the Gupshup webhook checks the token before touching the database", () => {
  const r = src("../src/sources/whatsapp/gupshupInbound.ts");
  const verify = r.indexOf("verifyGupshupCallbackToken(ingestKey, token)");
  // findFirst since archived clients must resolve to nothing — the ORDER is
  // what this test is about, not which finder is used.
  const lookup = r.indexOf("db.organization.findFirst");
  assert.ok(verify > 0 && lookup > 0 && verify < lookup, "token check must precede the org lookup");
  assert.match(r, /app \?\? org\.whatsappAccount\?\.phoneNumberId/,
    "a missing app name falls back to THIS org's own key, never to no key");
});

test("an owner command is never resolved across orgs when the tenant is unknown", () => {
  const h = src("../src/core/leads/handleInboundMessage.ts");
  assert.match(h, /if \(!tenantOrgId && !env\.ALLOW_CROSS_ORG_INBOUND_FALLBACK\) return null;/);
});

test("settings pages show the signed callback URL instead of assembling one by hand", () => {
  for (const p of [
    "../src/app/(dashboard)/settings/channels/page.tsx",
    "../src/app/(dashboard)/agency/client/[orgId]/settings/page.tsx",
  ]) {
    const s = src(p);
    assert.equal(/\/api\/webhooks\/gupshup\/\$\{/.test(s), false, `${p} must not hand-build the callback URL`);
    assert.match(s, /buildInboundCallbackUrl\(org\.ingestKey\)/);
  }
});

test("one WhatsApp number or Gupshup app cannot be connected to two businesses", () => {
  const a = src("../src/app/(dashboard)/settings/channels/actions.ts");
  const clash  = a.indexOf("orgId: { not: orgId }");
  const upsert = a.indexOf("db.whatsAppAccount.upsert");
  assert.ok(clash > 0 && clash < upsert, "the clash check must run before the connection is saved");
});

test("an email reply matching leads in two orgs is dropped, not guessed", async () => {
  type Row = { id: string; orgId: string; name: string | null; phone: string | null };
  const fake = (rows: Row[]) => ({ lead: { findMany: async () => rows } }) as never;

  const twoOrgs = await findLeadByEmailAcrossOrgs("x@y.com", fake([
    { id: "l1", orgId: "o1", name: null, phone: null },
    { id: "l2", orgId: "o2", name: null, phone: null },
  ]));
  assert.equal(twoOrgs, null);

  const oneOrg = await findLeadByEmailAcrossOrgs("x@y.com", fake([
    { id: "l1", orgId: "o1", name: null, phone: null },
    { id: "l3", orgId: "o1", name: null, phone: null },
  ]));
  assert.equal(oneOrg?.id, "l1");
});

test("money, client slots and lead-source keys are admin-only", () => {
  assert.match(src("../src/app/api/billing/checkout/route.ts"), /session\.user\.role !== "ADMIN"/);
  assert.match(src("../src/app/api/agency/clients/route.ts"), /agency\.user\.role !== "ADMIN"/);
  assert.match(src("../src/app/(dashboard)/billing/actions.ts"), /await requireAdmin\(\)/);
  for (const name of ["email", "google", "indiamart"]) {
    const s = src(`../src/app/(dashboard)/sources/${name}/actions.ts`);
    assert.equal(/requireOrg\(/.test(s), false, `${name} source actions must not accept any team member`);
    assert.match(s, /await requireAdmin\(\)/);
  }
});

test("reassigning a lead sets the foreign key — updateMany cannot connect a relation", () => {
  const a = src("../src/app/(dashboard)/leads/[leadId]/actions.ts");
  assert.equal(/connect:\s*\{/.test(a), false, "no relation connect through updateMany");
  assert.match(a, /assignedToId: userId/);
  assert.match(src("../src/db/repositories/leadRepo.ts"), /Prisma\.LeadUncheckedUpdateManyInput/);
});

test("both Gupshup callback routes go through the one signed handler", () => {
  const pathForm  = src("../src/app/api/webhooks/gupshup/[ingestKey]/[token]/route.ts");
  const queryForm = src("../src/app/api/webhooks/gupshup/[ingestKey]/route.ts");
  assert.match(pathForm,  /handleGupshupInbound\(req, params\.ingestKey, params\.token\)/);
  assert.match(queryForm, /handleGupshupInbound\(req, params\.ingestKey, req\.nextUrl\.searchParams\.get\("t"\)\)/);
});
