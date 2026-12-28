/**
 * Templates created through the Graph API for Meta orgs Velolead provisions.
 * No database and no network: fetch and Prisma are faked.
 *
 * The properties that matter: retries never duplicate or fail, copy passes Meta's
 * published rules, a pending booking template can never hold up first contact,
 * manually connected orgs behave exactly as before, and one org's sync touches
 * only that org.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BOOKING_TEMPLATE_KEYS,
  CORE_TEMPLATE_KEYS,
  DEFAULT_TEMPLATES,
} from "../src/messaging/whatsapp/defaultTemplates";
import {
  buildCreateBody,
  ensureMetaTemplates,
  listMetaTemplates,
  mapMetaTemplates,
  normalizeMetaStatus,
  type MetaTemplateResult,
  type MetaTemplateRow,
} from "../src/messaging/whatsapp/providers/metaTemplates";
import {
  bookingTemplatesApproved,
  maxTemplateWaitAttempts,
  templatesPending,
  TEMPLATE_STATUS_PROVISION_FAILED,
} from "../src/messaging/whatsapp/waCreds";
import {
  beginMetaTemplateProvisioning,
  configAfterFailure,
  configAfterSync,
  pollManagedMetaTemplates,
  requestTemplateRefreshForWaba,
  syncMetaTemplates,
  type MetaTemplateDeps,
} from "../src/core/org/metaTemplateSync";
import { resolveSetupNotice } from "../src/core/org/setupStatus";

const LANG = "en";
const ALL_NAMES = DEFAULT_TEMPLATES.map((d) => d.elementName);

function row(name: string, status = "PENDING", language = LANG): MetaTemplateRow {
  return { id: `id-${name}`, name, language, status };
}

/** A fake Meta account. Records calls, and can refuse named templates. */
function fakeMeta(t: { mock: { method: Function } }, opts: {
  rows?: MetaTemplateRow[];
  refuse?: Record<string, { status: number; body: unknown; alsoExists?: boolean }>;
} = {}) {
  const rows = [...(opts.rows ?? [])];
  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (init.method === "POST") {
      const body = JSON.parse(String(init.body)) as { name: string; language: string };
      const refusal = opts.refuse?.[body.name];
      if (refusal) {
        if (refusal.alsoExists) rows.push(row(body.name, "APPROVED", body.language));
        return new Response(JSON.stringify(refusal.body), { status: refusal.status });
      }
      rows.push(row(body.name, "PENDING", body.language));
      return new Response(JSON.stringify({ id: "x", status: "PENDING" }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: rows }), { status: 200 });
  });
  return { calls, posts: () => calls.filter((c) => c.init.method === "POST") };
}

const ARGS = { wabaId: "WABA-1", accessToken: "SECRET-TOKEN", language: LANG };

// ── Copy against Meta's published rejection rules ────────────────────────────

for (const def of DEFAULT_TEMPLATES) {
  test(`${def.elementName} does not start or end with a variable`, () => {
    assert.doesNotMatch(def.content.trim(), /^\{\{\d+\}\}/);
    assert.doesNotMatch(def.content.trim(), /\{\{\d+\}\}$/);
  });

  test(`${def.elementName} has one sample per sequential variable`, () => {
    const found = Array.from(def.content.matchAll(/\{\{(\d+)\}\}/g), (m) => Number(m[1]));
    assert.deepEqual(found, found.map((_, i) => i + 1));
    assert.equal(def.samples.length, found.length);
  });

  test(`${def.elementName} has a valid name and fits the body limit`, () => {
    assert.match(def.elementName, /^[a-z0-9_]+$/);
    assert.ok(def.content.length <= 1024);
  });
}

// ── Creating templates ───────────────────────────────────────────────────────

test("the create body uses the shared copy and Meta's example shape", () => {
  const def = DEFAULT_TEMPLATES.find((d) => d.key === "ownerAlert")!;
  assert.deepEqual(buildCreateBody(def, "en"), {
    name: def.elementName,
    language: "en",
    category: "UTILITY",
    allow_category_change: true,
    parameter_format: "POSITIONAL",
    components: [{ type: "BODY", text: def.content, example: { body_text: [def.samples] } }],
  });
});

test("an empty account gets every default, and the token never enters a URL", async (t) => {
  const meta = fakeMeta(t);
  const result = await ensureMetaTemplates(ARGS);
  assert.equal(meta.posts().length, DEFAULT_TEMPLATES.length);
  assert.equal(result.status, "pending");
  for (const call of meta.calls) {
    assert.ok(!call.url.includes("SECRET-TOKEN"));
    assert.equal((call.init.headers as Record<string, string>).Authorization, "Bearer SECRET-TOKEN");
  }
});

test("running twice creates nothing the second time", async (t) => {
  const meta = fakeMeta(t, { rows: ALL_NAMES.map((n) => row(n)) });
  const result = await ensureMetaTemplates(ARGS);
  assert.equal(meta.posts().length, 0);
  assert.deepEqual(result.failures, {});
});

test("only missing templates are created", async (t) => {
  const meta = fakeMeta(t, { rows: [row("velolead_lead_reply", "APPROVED")] });
  await ensureMetaTemplates(ARGS);
  assert.equal(meta.posts().length, DEFAULT_TEMPLATES.length - 1);
});

test("the same name in another language does not count", async (t) => {
  const meta = fakeMeta(t, { rows: ALL_NAMES.map((n) => row(n, "APPROVED", "en_US")) });
  await ensureMetaTemplates(ARGS);
  assert.equal(meta.posts().length, DEFAULT_TEMPLATES.length);
});

test("'already exists' is not a failure, whatever error Meta used to say it", async (t) => {
  fakeMeta(t, {
    refuse: {
      velolead_lead_reply: { status: 400, alsoExists: true, body: { error: { code: 100, message: "name exists" } } },
    },
  });
  const result = await ensureMetaTemplates(ARGS);
  assert.deepEqual(result.failures, {});
  assert.equal(result.statuses.velolead_lead_reply, "APPROVED");
});

test("a real refusal is reported by name and does not stop the others", async (t) => {
  const meta = fakeMeta(t, {
    refuse: {
      velolead_owner_alert: { status: 400, body: { error: { code: 100, message: "Bad body" } } },
    },
  });
  const result = await ensureMetaTemplates(ARGS);
  assert.equal(meta.posts().length, DEFAULT_TEMPLATES.length);
  assert.match(result.failures.velolead_owner_alert, /Bad body/);
  assert.equal(result.status, TEMPLATE_STATUS_PROVISION_FAILED);
});

test("a token inside a Graph error is scrubbed", async (t) => {
  fakeMeta(t, {
    refuse: {
      velolead_owner_alert: {
        status: 400,
        body: { error: { message: "bad access_token=EAAGm0PX4ZCpsBAxxxxxxxxxxxxxxxxxxxxx" } },
      },
    },
  });
  const result = await ensureMetaTemplates(ARGS);
  assert.ok(!result.failures.velolead_owner_alert.includes("EAAGm0PX4ZCpsBA"));
});

test("the list follows Meta's paging", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    const first = !url.includes("after=");
    return new Response(JSON.stringify(first
      ? { data: [row("a")], paging: { cursors: { after: "CUR" }, next: "https://next" } }
      : { data: [row("b")], paging: { cursors: { after: "END" } } }), { status: 200 });
  });
  const rows = await listMetaTemplates(ARGS);
  assert.deepEqual(rows.map((r) => r.name), ["a", "b"]);
  assert.equal(urls.length, 2);
});

// ── Readiness: CORE vs BOOKING ───────────────────────────────────────────────

const coreNames = DEFAULT_TEMPLATES.filter((d) => (CORE_TEMPLATE_KEYS as readonly string[]).includes(d.key)).map((d) => d.elementName);
const bookingNames = DEFAULT_TEMPLATES.filter((d) => (BOOKING_TEMPLATE_KEYS as readonly string[]).includes(d.key)).map((d) => d.elementName);

test("a pending booking template leaves core approved", () => {
  const r = mapMetaTemplates(
    [...coreNames.map((n) => row(n, "APPROVED")), ...bookingNames.map((n) => row(n, "PENDING"))],
    LANG,
  );
  assert.equal(r.status, "approved");
  assert.equal(r.bookingStatus, "pending");
});

test("a rejected booking template leaves core approved", () => {
  const r = mapMetaTemplates(
    [...coreNames.map((n) => row(n, "APPROVED")), ...bookingNames.map((n) => row(n, "REJECTED"))],
    LANG,
  );
  assert.equal(r.status, "approved");
  assert.equal(r.bookingStatus, "rejected");
});

test("a missing core template is a failure, not a wait", () => {
  const r = mapMetaTemplates(coreNames.slice(1).map((n) => row(n, "APPROVED")), LANG);
  assert.equal(r.status, TEMPLATE_STATUS_PROVISION_FAILED);
});

test("paused and disabled cannot send, so they do not read as a wait", () => {
  for (const s of ["PAUSED", "DISABLED", "REJECTED", "ARCHIVED", "DELETED"]) {
    assert.equal(normalizeMetaStatus(s), "REJECTED", s);
  }
  for (const s of ["PENDING", "IN_APPEAL", "A_NEW_STATUS"]) {
    assert.equal(normalizeMetaStatus(s), "PENDING", s);
  }
  assert.equal(normalizeMetaStatus("APPROVED"), "APPROVED");
});

const managed = (templateStatus: string, bookingTemplateStatus = "approved") => ({
  provider: "meta_cloud",
  providerConfig: { managedTemplates: true, templateStatus, bookingTemplateStatus },
  phoneNumberId: "p",
  accessToken: "t",
});

test("a managed Meta org defers first contact until core is approved", () => {
  assert.equal(templatesPending(managed("pending")), true);
  assert.equal(templatesPending(managed("rejected")), true);
  assert.equal(templatesPending(managed(TEMPLATE_STATUS_PROVISION_FAILED)), true);
  assert.equal(templatesPending(managed("approved")), false);
});

test("a managed Meta org's reminders wait on the booking status alone", () => {
  assert.equal(bookingTemplatesApproved(managed("approved", "pending")), false);
  assert.equal(templatesPending(managed("approved", "pending")), false);
  assert.equal(bookingTemplatesApproved(managed("approved", "approved")), true);
});

test("a manually connected Meta org behaves exactly as before", () => {
  for (const providerConfig of [null, undefined, {}, { templateStatus: "pending" }]) {
    const creds = { provider: "meta_cloud", providerConfig, phoneNumberId: "p", accessToken: "t" };
    assert.equal(templatesPending(creds), false);
    assert.equal(bookingTemplatesApproved(creds), true);
  }
});

test("a managed Meta org waits past Meta's 24-hour review, others keep their limit", () => {
  const managedHours = (maxTemplateWaitAttempts(managed("pending")) * 10) / 60;
  assert.ok(managedHours > 24, `only ${managedHours}h`);
  assert.equal(maxTemplateWaitAttempts({ provider: "gupshup", phoneNumberId: "p", accessToken: "t" }), 18);
  assert.equal(maxTemplateWaitAttempts({ provider: "meta_cloud", phoneNumberId: "p", accessToken: "t" }), 18);
  assert.equal(maxTemplateWaitAttempts(null), 18);
});

// ── Recording status ─────────────────────────────────────────────────────────

const RESULT: MetaTemplateResult = {
  names: { leadReply: "velolead_lead_reply" },
  templateIds: { velolead_lead_reply: "1" },
  statuses: { velolead_lead_reply: "APPROVED" },
  status: "approved",
  bookingStatus: "pending",
  failures: {},
};

test("a sync keeps other config and clears an old error", () => {
  const cfg = configAfterSync({ managedTemplates: true, other: 1, templateError: "old" }, RESULT);
  assert.equal(cfg.other, 1);
  assert.equal(cfg.managedTemplates, true);
  assert.equal(cfg.templateStatus, "approved");
  assert.equal(cfg.templateError, undefined);
});

test("a blip does not un-approve an org that was already submitted", () => {
  const cfg = configAfterFailure(
    { templateStatus: "approved", bookingTemplateStatus: "approved", templateIds: { a: "1" } },
    "timeout",
  );
  assert.equal(cfg.templateStatus, "approved");
  assert.equal(cfg.templateError, "timeout");
});

test("failing before anything was submitted does not promise an approval", () => {
  const cfg = configAfterFailure({ templateStatus: "pending" }, "bad token");
  assert.equal(cfg.templateStatus, TEMPLATE_STATUS_PROVISION_FAILED);
  assert.equal(cfg.bookingTemplateStatus, TEMPLATE_STATUS_PROVISION_FAILED);
});

// ── Tenant scoping, with a fake database ─────────────────────────────────────

type FakeAccount = {
  orgId: string;
  provider: string;
  wabaId: string | null;
  accessTokenEnc: string;
  templateLanguage: string;
  templates: unknown;
  providerConfig: unknown;
  status: string;
};

function account(orgId: string, extra: Partial<FakeAccount> = {}): FakeAccount {
  return {
    orgId,
    provider: "meta_cloud",
    wabaId: `WABA-${orgId}`,
    accessTokenEnc: `enc-${orgId}`,
    templateLanguage: "en",
    templates: null,
    providerConfig: { managedTemplates: true, templateStatus: "pending", bookingTemplateStatus: "pending" },
    status: "connected",
    ...extra,
  };
}

function fakeDeps(accounts: FakeAccount[], ensure?: MetaTemplateDeps["ensure"]) {
  const updates: { where: { orgId: string }; data: Record<string, unknown> }[] = [];
  const enqueued: string[] = [];
  const ensured: { wabaId: string; accessToken: string; language: string }[] = [];
  const matches = (a: FakeAccount, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => (a as Record<string, unknown>)[k] === v);
  const deps = {
    db: {
      whatsAppAccount: {
        findUnique: async ({ where }: { where: { orgId: string } }) =>
          accounts.find((a) => a.orgId === where.orgId) ?? null,
        findMany: async ({ where }: { where: Record<string, unknown> }) =>
          accounts.filter((a) => matches(a, where)),
        updateMany: async (args: { where: { orgId: string }; data: Record<string, unknown> }) => {
          updates.push(args);
          return { count: 1 };
        },
      },
    },
    ensure: ensure ?? (async (args) => { ensured.push(args); return RESULT; }),
    decrypt: (c: string) => c.replace("enc-", "token-"),
    enqueue: async (orgId: string) => { enqueued.push(orgId); },
  } as unknown as MetaTemplateDeps;
  return { deps, updates, enqueued, ensured };
}

test("a sync uses that org's own WABA and token, and writes only that org", async () => {
  const f = fakeDeps([account("A"), account("B")]);
  await syncMetaTemplates("A", f.deps);
  assert.deepEqual(f.ensured, [{ wabaId: "WABA-A", accessToken: "token-A", language: "en" }]);
  assert.equal(f.updates.length, 1);
  assert.equal(f.updates[0].where.orgId, "A");
});

test("a sync never touches a manually connected org", async () => {
  const f = fakeDeps([account("A", { providerConfig: null })]);
  assert.equal(await syncMetaTemplates("A", f.deps), null);
  assert.equal(f.ensured.length, 0);
  assert.equal(f.updates.length, 0);
});

test("a failed sync is recorded and thrown, so the job retries", async () => {
  const f = fakeDeps([account("A")], async () => { throw new Error("Meta is down"); });
  await assert.rejects(syncMetaTemplates("A", f.deps), /Meta is down/);
  const cfg = f.updates[0].data.providerConfig as Record<string, unknown>;
  assert.equal(cfg.templateStatus, TEMPLATE_STATUS_PROVISION_FAILED);
  assert.equal(cfg.templateError, "Meta is down");
});

test("the webhook trigger queues managed orgs on that WABA and nothing else", async () => {
  const f = fakeDeps([
    account("A", { wabaId: "SHARED" }),
    account("manual", { wabaId: "SHARED", providerConfig: null }),
    account("other"),
  ]);
  assert.equal(await requestTemplateRefreshForWaba("SHARED", f.deps), 1);
  assert.deepEqual(f.enqueued, ["A"]);
  assert.equal(f.ensured.length, 0); // no Graph call in the request path
});

test("the poll skips approved, manual and broken connections", async () => {
  const f = fakeDeps([
    account("pending"),
    account("bookingOnly", { providerConfig: { managedTemplates: true, templateStatus: "approved", bookingTemplateStatus: "pending" } }),
    account("done", { providerConfig: { managedTemplates: true, templateStatus: "approved", bookingTemplateStatus: "approved" } }),
    account("manual", { providerConfig: null }),
    account("broken", { status: "needs_reconnect" }),
  ]);
  assert.equal(await pollManagedMetaTemplates(f.deps), 2);
  assert.deepEqual(f.enqueued, ["pending", "bookingOnly"]);
});

test("beginning marks the org managed and pending before anything is sent", async () => {
  const f = fakeDeps([account("A", { providerConfig: null })]);
  assert.deepEqual(await beginMetaTemplateProvisioning("A", f.deps), { ok: true });
  const cfg = f.updates[0].data.providerConfig as Record<string, unknown>;
  assert.equal(cfg.managedTemplates, true);
  assert.equal(cfg.templateStatus, "pending");
  assert.deepEqual(f.enqueued, ["A"]);
});

test("beginning refuses a connection it cannot serve", async () => {
  const noWaba = fakeDeps([account("A", { wabaId: null })]);
  assert.ok("error" in await beginMetaTemplateProvisioning("A", noWaba.deps));
  const gupshup = fakeDeps([account("A", { provider: "gupshup" })]);
  assert.ok("error" in await beginMetaTemplateProvisioning("A", gupshup.deps));
  assert.equal(noWaba.updates.length + gupshup.updates.length, 0);
});

test("a queue failure does not fail the owner's connection", async () => {
  const f = fakeDeps([account("A")]);
  f.deps.enqueue = async () => { throw new Error("queue down"); };
  assert.deepEqual(await beginMetaTemplateProvisioning("A", f.deps), { ok: true });
});

// ── What the owner is told ───────────────────────────────────────────────────

const metaWa = (providerConfig: unknown) => ({ provider: "meta_cloud", providerConfig, status: "connected" });

test("the owner sees why leads are waiting on a managed Meta org", () => {
  const notice = (s: string) => resolveSetupNotice({}, metaWa({ managedTemplates: true, templateStatus: s }));
  assert.equal(notice("pending")?.severity, "warning");
  assert.match(notice("pending")!.body, /saved/);
  assert.equal(notice("rejected")?.severity, "critical");
  assert.equal(notice(TEMPLATE_STATUS_PROVISION_FAILED)?.severity, "critical");
});

test("a manually connected Meta org gets no template notice", () => {
  const notice = resolveSetupNotice({}, metaWa(null));
  assert.ok(!/template/i.test(`${notice?.title} ${notice?.body}`));
});

test("no template notice says a new SIM is needed", () => {
  for (const s of ["pending", "rejected", TEMPLATE_STATUS_PROVISION_FAILED]) {
    const n = resolveSetupNotice({}, metaWa({ managedTemplates: true, templateStatus: s }));
    assert.doesNotMatch(`${n?.title} ${n?.body}`, /SIM/i);
  }
});
