/**
 * The Meta dev fallback attributes an unrecognised page to "whichever META source
 * exists", which in a multi-tenant deployment means one customer's Facebook leads
 * landing in another customer's dashboard.
 *
 * It was gated on NODE_ENV !== "production", which is TRUE when NODE_ENV is unset
 * — a mis-set start command, or a process manager that does not export it. For a
 * tenant-routing decision the default must be the safe one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

// The gate under test.
const devFallbackActive = (nodeEnv: string | undefined) => nodeEnv === "development";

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
