/**
 * Meta answers a call to an expired Graph version from a newer one without any
 * error, so a stale hardcoded version never shows up as a failure. It stayed on
 * v19.0 in five separate files for five months after v19.0 expired. One constant,
 * and nothing allowed to spell a version in its own URL.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { GRAPH_VERSION } from "@/lib/metaGraphVersion";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

test("the Graph version looks like a real version", () => {
  assert.match(GRAPH_VERSION, /^v\d+\.0$/);
});

test("no file spells a Graph version or declares its own constant", () => {
  const offenders = [...sourceFiles("src"), ...sourceFiles("worker")]
    .filter((file) => !file.endsWith("metaGraphVersion.ts"))
    .filter((file) => {
      const source = readFileSync(file, "utf8");
      return /facebook\.com\/v\d+\.\d+/.test(source)
        || /const GRAPH_VERSION\s*=/.test(source);
    });
  assert.deepEqual(offenders, []);
});
