/**
 * The widget script interpolates the ingestKey into a JavaScript string literal
 * and is served from our own origin with a one-hour cache. A key that is not a
 * uuid must never reach that literal — otherwise a crafted URL turns this route
 * into a way to host attacker-written JavaScript on our domain.
 *
 * This file used to declare its own copy of the regex. It now imports the REAL
 * guard the widget route calls.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { isValidIngestKey } from "@/lib/ingestKey";

test("a real ingest key is accepted", () => {
  assert.ok(isValidIngestKey("3f2504e0-4f89-11d3-9a0c-0305e82c3301"));
  assert.ok(isValidIngestKey("3F2504E0-4F89-11D3-9A0C-0305E82C3301"));
});

test("a key that would break out of the JS string is refused", () => {
  assert.equal(isValidIngestKey('x";alert(1);var y="'), false);
  assert.equal(isValidIngestKey('3f2504e0-4f89-11d3-9a0c-0305e82c3301";alert(1);//'), false);
  assert.equal(isValidIngestKey("</script><script>alert(1)</script>"), false);
});

test("near-misses are refused", () => {
  assert.equal(isValidIngestKey(""), false);
  assert.equal(isValidIngestKey("not-a-uuid"), false);
  assert.equal(isValidIngestKey("3f2504e0-4f89-11d3-9a0c"), false);            // too short
  assert.equal(isValidIngestKey("3f2504e0-4f89-11d3-9a0c-0305e82c3301x"), false); // trailing
  assert.equal(isValidIngestKey("zf2504e0-4f89-11d3-9a0c-0305e82c3301"), false);  // non-hex
});

test("JSON.stringify neutralises a quote even if one ever got through", () => {
  // Defence in depth: the literal is emitted, not concatenated.
  assert.equal(JSON.stringify('a"b'), '"a\\"b"');
});

test("the widget route actually calls the guard", async () => {
  const src = await import("node:fs").then((fs) =>
    fs.readFileSync(new URL("../src/app/api/widget/[ingestKey]/route.ts", import.meta.url), "utf8"),
  );
  assert.ok(
    /if \(!isValidIngestKey\(ingestKey\)\)/.test(src),
    "the widget route must reject a malformed key via isValidIngestKey()",
  );
  assert.ok(
    !/const UUID = \//.test(src),
    "the route must not carry its own copy of the uuid regex",
  );
});

test("the widget never claims success on a non-2xx", async () => {
  // A 401 (rotated ingest key), 422, 429 or 500 all return a JSON body and the
  // fetch promise resolves. Branching on the promise instead of the status told
  // the visitor "we'll be in touch", reset the form, and dropped the enquiry —
  // the one failure this product is built not to have.
  const fs = await import("node:fs");
  const src = fs.readFileSync(
    new URL("../src/app/api/widget/[ingestKey]/route.ts", import.meta.url),
    "utf8",
  );

  assert.ok(/if\(r\.ok\)\{/.test(src), "the submit handler must branch on r.ok");
  assert.ok(
    !/\.then\(function\(r\)\{return r\.json\(\)\}\)\.then\(function\(\)\{/.test(src),
    "the success branch must not be reached by a bare .then() chain",
  );

  // The success copy must sit INSIDE the r.ok branch, ahead of its return.
  const okBranch = src.slice(src.indexOf("if(r.ok){"), src.indexOf("}).catch("));
  assert.ok(
    okBranch.indexOf("Thank you!") !== -1 && okBranch.indexOf("Thank you!") < okBranch.indexOf("return;"),
    "the thank-you must only be shown on a 2xx",
  );

  // A failed submit has to leave the visitor able to retry.
  assert.ok(
    /btn\.disabled=false;btn\.textContent="Send Enquiry";/.test(src),
    "a failed submit must re-enable the button so the enquiry can be sent again",
  );
});
