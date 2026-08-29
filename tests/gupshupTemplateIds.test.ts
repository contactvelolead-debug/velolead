/**
 * listAppTemplates — reading a SELF-MANAGED org's own Gupshup template ids.
 *
 * Why this matters: Gupshup sends by template UUID. The partner-provisioned path
 * learns those ids when it creates the templates; the self-serve path (owner
 * pastes their own API key and makes their own templates) had no source for them
 * at all, so every template send was doomed. This endpoint authenticates with the
 * app's OWN key — the key the owner already gave us — so the ids are readable.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { listAppTemplates, GupshupError } from "../src/messaging/whatsapp/providers/gupshup";

const realFetch = global.fetch;
let lastUrl: string | null = null;
let lastInit: any = null;

function mockFetch(response: { ok: boolean; status: number; body: unknown }): void {
  global.fetch = (async (url: unknown, init: unknown) => {
    lastUrl = String(url);
    lastInit = init;
    return { ok: response.ok, status: response.status, json: async () => response.body } as unknown as Response;
  }) as typeof fetch;
}

afterEach(() => {
  global.fetch = realFetch;
  lastUrl = null;
  lastInit = null;
});

const ROWS = {
  templates: [
    { id: "c6aecef6-bcb0-4fb1-8100-28c094e3bc6b", elementName: "velolead_lead_reply", status: "APPROVED", languageCode: "en" },
    { id: "6288db5e-824e-4fdf-990c-b157280f6db1", elementName: "velolead_owner_alert", status: "PENDING" },
  ],
};

test("hits the app-scoped listing endpoint with the app's own apikey", async () => {
  mockFetch({ ok: true, status: 200, body: ROWS });

  const rows = await listAppTemplates("their-own-key", "SharmaModular");

  assert.equal(lastUrl, "https://api.gupshup.io/sm/api/v1/template/list/SharmaModular");
  assert.equal(lastInit.headers.apikey, "their-own-key");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "c6aecef6-bcb0-4fb1-8100-28c094e3bc6b");
  assert.equal(rows[0].elementName, "velolead_lead_reply");
  assert.equal(rows[0].status, "APPROVED");
});

test("an app name with a space or slash cannot escape the path", async () => {
  mockFetch({ ok: true, status: 200, body: ROWS });
  await listAppTemplates("k", "Sharma Modular/../admin");
  assert.equal(lastUrl, "https://api.gupshup.io/sm/api/v1/template/list/Sharma%20Modular%2F..%2Fadmin");
});

test("rows missing an id or an elementName are dropped, not half-mapped", async () => {
  mockFetch({
    ok: true, status: 200,
    body: { templates: [
      { elementName: "velolead_follow_up", status: "APPROVED" },     // no id — unsendable
      { id: "abc", status: "APPROVED" },                             // no name — unmappable
      null,
      "garbage",
      { id: "6288db5e-824e-4fdf-990c-b157280f6db1", elementName: "velolead_follow_up", status: "APPROVED" },
    ] },
  });

  const rows = await listAppTemplates("k", "App");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].elementName, "velolead_follow_up");
});

test("a response with no templates array yields nothing rather than throwing", async () => {
  mockFetch({ ok: true, status: 200, body: { status: "success" } });
  assert.deepEqual(await listAppTemplates("k", "App"), []);
});

test("an HTTP failure throws GupshupError so the caller can log the real reason", async () => {
  mockFetch({ ok: false, status: 401, body: {} });
  await assert.rejects(
    () => listAppTemplates("wrong-key", "App"),
    (err: unknown) => err instanceof GupshupError && (err as GupshupError).status === 401,
  );
});

test("an apiBaseUrl override keeps the host and swaps only the API family", async () => {
  mockFetch({ ok: true, status: 200, body: ROWS });
  await listAppTemplates("k", "App", "https://api.eu.gupshup.io/wa/api/v1");
  assert.equal(lastUrl, "https://api.eu.gupshup.io/sm/api/v1/template/list/App");
});

test("missing status is recorded as UNKNOWN, never silently treated as APPROVED", async () => {
  mockFetch({ ok: true, status: 200, body: { templates: [{ id: "x", elementName: "n" }] } });
  const rows = await listAppTemplates("k", "App");
  assert.equal(rows[0].status, "UNKNOWN");
});
