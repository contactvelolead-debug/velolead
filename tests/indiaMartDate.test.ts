/**
 * IndiaMART's API takes IST wall-clock timestamps. Rendering them with the
 * server's LOCAL clock meant a UTC host asked for a window ending 5h30m early,
 * and every lead inside that gap was never fetched.
 */
import { fetchIndiaMartLeads, imPollWindow, ImKeyRejectedError, normalizeImLead } from "../src/sources/indiamart/indiaMartSource";
import { test } from "node:test";
import assert from "node:assert/strict";
import { toImDate } from "../src/sources/indiamart/indiaMartSource";

test("an instant renders as its IST wall clock, not UTC", () => {
  // 2026-08-27T18:00:00Z is 23:30 IST the same day.
  assert.equal(toImDate(new Date("2026-08-27T18:00:00Z")), "27-Aug-2026 23:30:00");
});

test("an instant that crosses IST midnight rolls the date forward", () => {
  // 2026-08-27T19:00:00Z is 00:30 IST on the 28th.
  assert.equal(toImDate(new Date("2026-08-27T19:00:00Z")), "28-Aug-2026 00:30:00");
});

test("midnight UTC is 05:30 the same IST day", () => {
  assert.equal(toImDate(new Date("2026-08-27T00:00:00Z")), "27-Aug-2026 05:30:00");
});

test("a month boundary rolls correctly", () => {
  // 2026-08-31T19:00:00Z is 00:30 IST on 1 September.
  assert.equal(toImDate(new Date("2026-08-31T19:00:00Z")), "01-Sep-2026 00:30:00");
});

test("the result does not depend on the server's own timezone", () => {
  const before = process.env.TZ;
  const d = new Date("2026-08-27T18:00:00Z");
  const expected = "27-Aug-2026 23:30:00";
  for (const tz of ["UTC", "America/New_York", "Asia/Kolkata"]) {
    process.env.TZ = tz;
    assert.equal(toImDate(d), expected, `wrong under TZ=${tz}`);
  }
  process.env.TZ = before;
});

// ── The response format, and what must never move the poll cursor ──────────

function withResponse(status: number, body: unknown) {
  const real = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(status === 204 ? null : JSON.stringify(body), { status })) as typeof fetch;
  return fetchIndiaMartLeads("KEY", new Date(0), new Date(1)).finally(() => { globalThis.fetch = real; });
}

const documented = {
  CODE: 200, STATUS: "SUCCESS", MESSAGE: "", TOTAL_RECORDS: 1,
  RESPONSE: [{
    UNIQUE_QUERY_ID: 2500000001, QUERY_TYPE: "W", QUERY_TIME: "2026-11-04 10:00:00",
    SENDER_NAME: "Rahul", SENDER_MOBILE: "+91-9876543210", SENDER_EMAIL: "r@example.com",
    SENDER_COUNTRY_ISO: "IN", SUBJECT: "Enquiry", QUERY_MESSAGE: "Rate kya hai?",
  }],
};

test("the documented format produces a contactable lead", async () => {
  const [raw] = await withResponse(200, documented);
  const lead = normalizeImLead(raw, "org", "src");
  assert.equal(lead.providerLeadId, "2500000001");
  assert.equal(lead.name, "Rahul");
  assert.equal(lead.phone, "+919876543210");
  assert.equal(lead.email, "r@example.com");
  assert.match(String((lead.rawPayload as { message: string }).message), /Rate kya hai/);
});

test("the older format this parser first expected still works", async () => {
  const rows = await withResponse(200, {
    CODE: "200", MESSAGE: "ok",
    RESPONSE: { STATUS: "SUCCESS", TOTALRECORDS: 1, DATA: [{ UNIQUE_QUERY_ID: "9", FULLNAME: "Asha", MOBILE: "9876543210" }] },
  });
  const lead = normalizeImLead(rows[0], "org", "src");
  assert.equal(lead.name, "Asha");
  assert.equal(lead.phone, "+919876543210");
});

test("IndiaMART's placeholder is not used as a person's name", () => {
  const lead = normalizeImLead({ UNIQUE_QUERY_ID: "1", SENDER_NAME: "IndiaMART Buyer" } as never, "o", "s");
  assert.equal(lead.name, null);
});

test("no leads in the window is a normal empty result", async () => {
  const none = { CODE: 204, STATUS: "FAILURE", MESSAGE: "There are no leads", TOTAL_RECORDS: 0, RESPONSE: [] };
  assert.deepEqual(await withResponse(200, none), []);
  assert.deepEqual(await withResponse(204, null), []);
});

test("a rejected key says so, so the owner can be told", async () => {
  await assert.rejects(
    withResponse(401, { CODE: 401, STATUS: "FAILURE", MESSAGE: "Key expired", RESPONSE: [] }),
    ImKeyRejectedError,
  );
});

test("anything that cannot prove 'no leads' throws, so the cursor stays put", async () => {
  const failure = (CODE: number) => ({ CODE, STATUS: "FAILURE", MESSAGE: "x", TOTAL_RECORDS: 0, RESPONSE: [] });
  await assert.rejects(withResponse(200, failure(429)));
  await assert.rejects(withResponse(200, failure(400)));
  await assert.rejects(withResponse(500, failure(500)));
  await assert.rejects(withResponse(200, { something: "else" }));
  await assert.rejects(withResponse(200, { CODE: 200, MESSAGE: "ok", RESPONSE: { DATA: "nope" } }));
  await assert.rejects(withResponse(200, { CODE: 200, MESSAGE: "ok" }));
});

test("a gap longer than IndiaMART's 7-day limit is walked through, not refused", () => {
  const from = new Date("2026-10-01T00:00:00Z");
  const now  = new Date("2026-11-01T00:00:00Z");
  assert.equal(imPollWindow(from, now).to.toISOString(), "2026-10-08T00:00:00.000Z");
  const recent = new Date("2026-10-31T00:00:00Z");
  assert.equal(imPollWindow(recent, now).to.toISOString(), now.toISOString());
});
