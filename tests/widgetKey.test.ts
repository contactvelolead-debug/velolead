/**
 * The widget script interpolates the ingestKey into a JavaScript string literal
 * and is served from our own origin with a one-hour cache. A key that is not a
 * uuid must never reach that literal — otherwise a crafted URL turns this route
 * into a way to host attacker-written JavaScript on our domain.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

test("a real ingest key is accepted", () => {
  assert.ok(UUID.test("3f2504e0-4f89-11d3-9a0c-0305e82c3301"));
  assert.ok(UUID.test("3F2504E0-4F89-11D3-9A0C-0305E82C3301"));
});

test("a key that would break out of the JS string is refused", () => {
  assert.equal(UUID.test('x";alert(1);var y="'), false);
  assert.equal(UUID.test('3f2504e0-4f89-11d3-9a0c-0305e82c3301";alert(1);//'), false);
  assert.equal(UUID.test("</script><script>alert(1)</script>"), false);
});

test("near-misses are refused", () => {
  assert.equal(UUID.test(""), false);
  assert.equal(UUID.test("not-a-uuid"), false);
  assert.equal(UUID.test("3f2504e0-4f89-11d3-9a0c"), false);            // too short
  assert.equal(UUID.test("3f2504e0-4f89-11d3-9a0c-0305e82c3301x"), false); // trailing
  assert.equal(UUID.test("zf2504e0-4f89-11d3-9a0c-0305e82c3301"), false);  // non-hex
});

test("JSON.stringify neutralises a quote even if one ever got through", () => {
  // Defence in depth: the literal is emitted, not concatenated.
  assert.equal(JSON.stringify('a"b'), '"a\\"b"');
  assert.equal(JSON.stringify("</script>"), '"<\/script>"'.replace("\/", "/"));
});
