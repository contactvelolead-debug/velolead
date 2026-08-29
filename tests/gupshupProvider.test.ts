/**
 * Unit tests for the Gupshup WhatsApp provider's payload building (pure mapping).
 * fetch is mocked — no network. Also verifies getProvider() routing:
 *   provider="gupshup"  → Gupshup API (api.gupshup.io)
 *   provider="meta_cloud" → Meta Graph API (graph.facebook.com)
 * Run: npm test
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { getProvider, GupshupError } from "../src/messaging/whatsapp/providers";
import type { WhatsAppSendCreds } from "../src/messaging/whatsapp/waCreds";

const realFetch = global.fetch;

interface Captured { url: string; init: any }
let captured: Captured | null = null;

function mockFetch(response: { ok: boolean; status: number; body: unknown }): void {
  global.fetch = (async (url: unknown, init: unknown) => {
    captured = { url: String(url), init };
    return {
      ok:     response.ok,
      status: response.status,
      json:   async () => response.body,
    } as unknown as Response;
  }) as typeof fetch;
}

afterEach(() => {
  global.fetch = realFetch;
  captured = null;
});

const gupshupCreds: WhatsAppSendCreds = {
  phoneNumberId: "ignored-for-gupshup",
  accessToken:   "test-api-key",        // decrypted Gupshup app API key → `apikey` header
  provider:      "gupshup",
  providerConfig: {
    appName:      "VeloleadApp",
    sourceNumber: "917834811114",
    templateIds:  { velolead_lead_reply: "c6aecef6-bcb0-4fb1-8100-28c094e3bc6b" },
  },
};

test("gupshup.sendText: hits /msg with apikey header + form body", async () => {
  mockFetch({ ok: true, status: 200, body: { status: "submitted", messageId: "msg-text-1" } });

  const out = await getProvider(gupshupCreds).sendText({ to: "919876543210", text: "Namaste!" });

  assert.equal(out.messageId, "msg-text-1");
  assert.equal(captured!.url, "https://api.gupshup.io/wa/api/v1/msg");
  assert.equal(captured!.init.headers.apikey, "test-api-key");
  assert.equal(captured!.init.headers["Content-Type"], "application/x-www-form-urlencoded");

  const body = new URLSearchParams(captured!.init.body);
  assert.equal(body.get("channel"), "whatsapp");
  assert.equal(body.get("source"), "917834811114");
  assert.equal(body.get("destination"), "919876543210");
  assert.equal(body.get("src.name"), "VeloleadApp");
  assert.deepEqual(JSON.parse(body.get("message")!), { type: "text", text: "Namaste!" });
});

test("gupshup.sendTemplate: maps templateName→UUID and hits /template/msg", async () => {
  mockFetch({ ok: true, status: 202, body: { status: "submitted", messageId: "msg-tmpl-1" } });

  const out = await getProvider(gupshupCreds).sendTemplate({
    to:           "919876543210",
    templateName: "velolead_lead_reply",
    language:     "en",            // ignored by Gupshup (UUID is language-specific)
    bodyParams:   ["Ravi"],
  });

  assert.equal(out.messageId, "msg-tmpl-1");
  assert.equal(captured!.url, "https://api.gupshup.io/wa/api/v1/template/msg");

  const body = new URLSearchParams(captured!.init.body);
  assert.equal(body.get("source"), "917834811114");
  assert.equal(body.get("destination"), "919876543210");
  assert.equal(body.get("src.name"), "VeloleadApp");
  assert.deepEqual(JSON.parse(body.get("template")!), { id: "c6aecef6-bcb0-4fb1-8100-28c094e3bc6b", params: ["Ravi"] });
});

test("gupshup.sendTemplate: a NAME with no known id is refused, not posted as an id", async () => {
  // This used to send the bare name where Gupshup documents a UUID. Gupshup
  // rejected it, and for a self-managed org — whose templateIds map was always
  // empty — that meant the very first WhatsApp message never sent, with an
  // opaque provider error as the only clue.
  mockFetch({ ok: true, status: 200, body: { status: "submitted", messageId: "m" } });

  await assert.rejects(
    () => getProvider(gupshupCreds).sendTemplate({
      to: "919876543210", templateName: "velolead_follow_up", language: "en", bodyParams: [],
    }),
    (err: unknown) =>
      err instanceof GupshupError && /no template id known for "velolead_follow_up"/.test((err as Error).message),
  );
  assert.equal(captured, null); // never spent a provider call on a doomed send
});

test("gupshup.sendTemplate: a caller that already passes a UUID still goes straight through", async () => {
  mockFetch({ ok: true, status: 200, body: { status: "submitted", messageId: "m" } });

  await getProvider(gupshupCreds).sendTemplate({
    to: "919876543210", templateName: "6288db5e-824e-4fdf-990c-b157280f6db1", language: "en", bodyParams: [],
  });

  const body = new URLSearchParams(captured!.init.body);
  assert.deepEqual(JSON.parse(body.get("template")!), { id: "6288db5e-824e-4fdf-990c-b157280f6db1", params: [] });
});

test("gupshup: a Gupshup API error throws GupshupError with the detail", async () => {
  mockFetch({ ok: false, status: 400, body: { status: "error", message: "Invalid destination" } });

  await assert.rejects(
    () => getProvider(gupshupCreds).sendText({ to: "bad", text: "hi" }),
    (err: unknown) => err instanceof GupshupError && /Invalid destination/.test((err as Error).message),
  );
});

test("gupshup: missing providerConfig throws (does not silently send)", async () => {
  mockFetch({ ok: true, status: 200, body: { status: "submitted", messageId: "x" } });
  const broken: WhatsAppSendCreds = { phoneNumberId: "p", accessToken: "k", provider: "gupshup" };

  await assert.rejects(
    () => getProvider(broken).sendText({ to: "919876543210", text: "hi" }),
    (err: unknown) => err instanceof GupshupError && /providerConfig/.test((err as Error).message),
  );
  assert.equal(captured, null); // never reached fetch
});

test("getProvider routing: meta_cloud org goes to Meta Graph API, not Gupshup", async () => {
  mockFetch({ ok: true, status: 200, body: { messages: [{ id: "wamid.123" }] } });
  const metaCreds: WhatsAppSendCreds = {
    phoneNumberId:    "PN-1",
    accessToken:      "meta-token",
    provider:         "meta_cloud",
    templateLanguage: "en",
  };

  const out = await getProvider(metaCreds).sendText({ to: "919876543210", text: "hi" });

  assert.equal(out.messageId, "wamid.123");
  assert.match(captured!.url, /graph\.facebook\.com/);
  assert.equal(captured!.init.headers.Authorization, "Bearer meta-token");
});
