/**
 * Unit tests for org-scoped lead lookups (multi-tenant correctness).
 * Uses injected fake Prisma delegates — no database connection.
 * Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import {
  findLeadByPhone,
  findLeadByPhoneAcrossOrgs,
  resolveOwnerReplyTarget,
  phoneVariants,
} from "../src/core/leads/findLead";

type FakeLead = {
  id: string;
  orgId: string;
  name: string | null;
  phone: string | null;
  email?: string | null;
  firstResponseAt: Date | null;
  createdAt: Date;
};

// Minimal in-memory Prisma "lead" delegate that honours where.orgId + where.OR,
// so a test failure means the production query forgot to scope by org.
function fakeLeadClient(leads: FakeLead[]): Pick<PrismaClient, "lead"> {
  return {
    lead: {
      findFirst: async ({ where, orderBy }: any) => {
        const orVals: string[] = (where.OR ?? []).map((o: any) => o.phone);
        let matched = leads.filter(
          (l) => l.orgId === where.orgId && l.phone != null && orVals.includes(l.phone),
        );
        // Honour orderBy so a query that forgets it fails this stub the same way
        // it would behave unpredictably against Postgres.
        if (orderBy?.createdAt === "desc") {
          matched = [...matched].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }
        const found = matched[0];
        return found ? { id: found.id, orgId: found.orgId, name: found.name, phone: found.phone } : null;
      },
      findMany: async ({ where }: any) => {
        const orVals: string[] = (where.OR ?? []).map((o: any) => o.phone);
        const matched = leads.filter((l) => {
          const phoneOk = where.OR ? l.phone != null && orVals.includes(l.phone) : true;
          const emailOk = where.email ? l.email === where.email : true;
          return phoneOk && emailOk;
        });
        // Emulate orderBy: firstResponseAt desc (nulls last), then createdAt desc.
        matched.sort((a, b) => {
          const fa = a.firstResponseAt?.getTime() ?? -Infinity;
          const fb = b.firstResponseAt?.getTime() ?? -Infinity;
          if (fb !== fa) return fb - fa;
          return b.createdAt.getTime() - a.createdAt.getTime();
        });
        return matched.map((l) => ({ id: l.id, orgId: l.orgId, name: l.name, phone: l.phone }));
      },
    },
  } as unknown as Pick<PrismaClient, "lead">;
}

type FakeEvent = { orgId: string; type: string; leadId: string; ownerWaMessageId?: string; createdAt: Date };
type FakeAlertLead = { id: string; orgId: string; name: string | null; status: string };

/**
 * Fake { event, lead } delegates for resolveOwnerReplyTarget. Honours where.orgId,
 * the createdAt lower bound, and the meta.equals quoted-alert match — so a test
 * failure means the production query dropped its tenant scope or its time window.
 */
function fakeOwnerReplyClient(
  events: FakeEvent[],
  leads: FakeAlertLead[],
): Pick<PrismaClient, "event" | "lead"> {
  const matchEvents = (where: any) =>
    events.filter((e) => {
      if (e.orgId !== where.orgId || e.type !== where.type) return false;
      if (where.createdAt?.gte && e.createdAt < where.createdAt.gte) return false;
      if (where.meta) return e.ownerWaMessageId === where.meta.equals;
      return true;
    });

  return {
    event: {
      findFirst: async ({ where }: any) => {
        const m = matchEvents(where);
        return m[0] ? { leadId: m[0].leadId } : null;
      },
      findMany: async ({ where, orderBy }: any) => {
        let m = matchEvents(where);
        if (orderBy?.createdAt === "desc") {
          m = [...m].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }
        return m.map((e) => ({ leadId: e.leadId }));
      },
    },
    lead: {
      findMany: async ({ where }: any) => {
        const ids: string[] = where.id?.in ?? [];
        return leads
          .filter((l) => ids.includes(l.id) && l.orgId === where.orgId)
          .map((l) => ({ id: l.id, name: l.name, status: l.status }));
      },
    },
  } as unknown as Pick<PrismaClient, "event" | "lead">;
}

function captureWarnings<T>(fn: () => Promise<T>): Promise<{ result: T; warnings: string[] }> {
  const warnings: string[] = [];
  const orig = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(String(args[0])); };
  return fn()
    .then((result) => ({ result, warnings }))
    .finally(() => { console.warn = orig; });
}

test("phoneVariants covers the common Indian formats", () => {
  assert.deepEqual(phoneVariants("+91 98765 43210"), ["+919876543210", "919876543210", "9876543210"]);
});

test("findLeadByPhone is org-scoped: two orgs sharing a phone never cross-match", async () => {
  const now = new Date();
  const client = fakeLeadClient([
    { id: "leadA", orgId: "orgA", name: "A", phone: "+919876543210", firstResponseAt: null, createdAt: now },
    { id: "leadB", orgId: "orgB", name: "B", phone: "+919876543210", firstResponseAt: null, createdAt: now },
  ]);

  const a = await findLeadByPhone("919876543210", "orgA", client);
  const b = await findLeadByPhone("919876543210", "orgB", client);

  assert.equal(a?.id, "leadA");
  assert.equal(a?.orgId, "orgA");
  assert.equal(b?.id, "leadB");
  assert.equal(b?.orgId, "orgB");

  // An org with no such lead returns null — never another org's lead.
  assert.equal(await findLeadByPhone("919876543210", "orgC", client), null);
});

test("findLeadByPhone returns the NEWEST lead when one phone has several", async () => {
  // A returning customer: ingestLead merges repeat enquiries only within 24h, so
  // the same person coming back next month is a second lead by design. Their reply
  // must land on the live one, not the stale thread — otherwise the dashboard files
  // it under the wrong enquiry and the classifier reads two conversations as one.
  // Deliberately stored oldest-first, so an unordered query would return the stale lead.
  const client = fakeLeadClient([
    { id: "old",  orgId: "orgA", name: "Rahul", phone: "+919876543210", firstResponseAt: null, createdAt: new Date("2026-01-10T09:00:00Z") },
    { id: "new",  orgId: "orgA", name: "Rahul", phone: "+919876543210", firstResponseAt: null, createdAt: new Date("2026-08-20T09:00:00Z") },
  ]);

  const found = await findLeadByPhone("919876543210", "orgA", client);
  assert.equal(found?.id, "new");
});

test("findLeadByPhoneAcrossOrgs picks most-recently-contacted and WARNS on multi-org", async () => {
  const old    = new Date(Date.now() - 2 * 86_400_000);
  const recent = new Date(Date.now() - 3_600_000);
  const client = fakeLeadClient([
    { id: "leadOld",    orgId: "orgA", name: "A", phone: "919876543210", firstResponseAt: old,    createdAt: old },
    { id: "leadRecent", orgId: "orgB", name: "B", phone: "919876543210", firstResponseAt: recent, createdAt: recent },
  ]);

  const { result, warnings } = await captureWarnings(() => findLeadByPhoneAcrossOrgs("919876543210", client));

  assert.equal(result?.id, "leadRecent");
  assert.equal(result?.orgId, "orgB");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /multiple orgs/);
});

test("findLeadByPhoneAcrossOrgs does NOT warn for a single-org match", async () => {
  const now = new Date();
  const client = fakeLeadClient([
    { id: "lead1", orgId: "orgA", name: null, phone: "919876543210", firstResponseAt: now, createdAt: now },
  ]);

  const { result, warnings } = await captureWarnings(() => findLeadByPhoneAcrossOrgs("919876543210", client));

  assert.equal(result?.id, "lead1");
  assert.equal(warnings.length, 0);
});

test("resolveOwnerReplyTarget is org-scoped, not globally-most-recent", async () => {
  const client = fakeOwnerReplyClient(
    [
      { orgId: "orgA", type: "ALERTED", leadId: "leadA", ownerWaMessageId: "wamidA", createdAt: new Date(Date.now() - 10_000) },
      { orgId: "orgB", type: "ALERTED", leadId: "leadB", ownerWaMessageId: "wamidB", createdAt: new Date() }, // globally newest
    ],
    [
      { id: "leadA", orgId: "orgA", name: "A", status: "CONTACTED" },
      { id: "leadB", orgId: "orgB", name: "B", status: "CONTACTED" },
    ],
  );

  // Fallback (no context id): org A must get its OWN lead, not orgB's newer alert.
  assert.deepEqual(await resolveOwnerReplyTarget("orgA", undefined, client), {
    kind: "matched", leadId: "leadA", matchedBy: "recent",
  });
  // Quoted-alert match is also scoped to the org.
  assert.deepEqual(await resolveOwnerReplyTarget("orgA", "wamidA", client), {
    kind: "matched", leadId: "leadA", matchedBy: "quote",
  });
  // A quoted id belonging to another org does not leak — it falls back within orgA.
  assert.deepEqual(await resolveOwnerReplyTarget("orgA", "wamidB", client), {
    kind: "matched", leadId: "leadA", matchedBy: "recent",
  });
});

test("resolveOwnerReplyTarget ignores alerts older than the 12h window", async () => {
  const stale = new Date(Date.now() - 13 * 60 * 60 * 1000);
  const client = fakeOwnerReplyClient(
    [{ orgId: "orgA", type: "ALERTED", leadId: "leadOld", ownerWaMessageId: "wamidOld", createdAt: stale }],
    [{ id: "leadOld", orgId: "orgA", name: "Old", status: "CONTACTED" }],
  );

  // Unquoted: too old to guess from — never silently mutate a stale lead.
  assert.deepEqual(await resolveOwnerReplyTarget("orgA", undefined, client), { kind: "none" });
  // Quoting the alert is still an exact match, however old it is.
  assert.deepEqual(await resolveOwnerReplyTarget("orgA", "wamidOld", client), {
    kind: "matched", leadId: "leadOld", matchedBy: "quote",
  });
});

test("resolveOwnerReplyTarget prefers the single UNHANDLED lead, else reports ambiguity", async () => {
  const now = Date.now();
  const events: FakeEvent[] = [
    { orgId: "orgA", type: "ALERTED", leadId: "leadNew",  ownerWaMessageId: "w1", createdAt: new Date(now - 1_000) },
    { orgId: "orgA", type: "ALERTED", leadId: "leadDone", ownerWaMessageId: "w2", createdAt: new Date(now - 2_000) },
  ];

  // "won" after "called": the already-handled lead stops competing for the guess.
  const oneLive = fakeOwnerReplyClient(events, [
    { id: "leadNew",  orgId: "orgA", name: "New",  status: "CONTACTED" },
    { id: "leadDone", orgId: "orgA", name: "Done", status: "QUALIFIED" },
  ]);
  assert.deepEqual(await resolveOwnerReplyTarget("orgA", undefined, oneLive), {
    kind: "matched", leadId: "leadNew", matchedBy: "recent",
  });

  // Two live leads — refuse to guess; the worker asks the owner to reply-quote.
  const twoLive = fakeOwnerReplyClient(events, [
    { id: "leadNew",  orgId: "orgA", name: "New",  status: "CONTACTED" },
    { id: "leadDone", orgId: "orgA", name: "Also", status: "CONTACTED" },
  ]);
  const ambiguous = await resolveOwnerReplyTarget("orgA", undefined, twoLive);
  assert.equal(ambiguous.kind, "ambiguous");
  assert.deepEqual(
    ambiguous.kind === "ambiguous" ? ambiguous.candidates.map((c) => c.name) : [],
    ["New", "Also"], // newest alert first
  );
});
