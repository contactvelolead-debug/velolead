/**
 * The Meta dev fallback attributes an unrecognised page to "whichever META source
 * exists", which in a multi-tenant deployment means one customer's Facebook leads
 * landing in another customer's dashboard.
 *
 * It was gated on NODE_ENV !== "production", which is TRUE when NODE_ENV is unset
 * — a mis-set start command, or a process manager that does not export it. For a
 * tenant-routing decision the default must be the safe one.
 *
 * This file used to re-declare the gate as a local lambda, so reverting the real
 * gate left it green. It now imports the REAL exported gate.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { devFallbackActive } from "@/sources/meta/fetchLeadFromGraph";

test("active only when development is explicit", () => {
  assert.equal(devFallbackActive("development"), true);
});

test("an UNSET NODE_ENV is treated as production — the bug", () => {
  assert.equal(devFallbackActive(undefined), false);
  // The old gate would have allowed it:
  assert.equal(undefined !== "production", true);
});

test("production and every other value fail closed", () => {
  for (const v of ["production", "test", "staging", "prod", ""]) {
    assert.equal(devFallbackActive(v), false, `should fail closed for ${JSON.stringify(v)}`);
  }
});

test("resolveSource actually gates the fallback on it", async () => {
  const src = await import("node:fs").then((fs) =>
    fs.readFileSync(new URL("../src/sources/meta/fetchLeadFromGraph.ts", import.meta.url), "utf8"),
  );
  assert.ok(
    /devFallbackActive\(process\.env\.NODE_ENV\)/.test(src),
    "the dev fallback must be gated by devFallbackActive(), not an inline comparison",
  );
  assert.ok(
    !/process\.env\.NODE_ENV\s*!==\s*"production"/.test(src),
    'the unsafe `!== "production"` gate must not come back',
  );
});
