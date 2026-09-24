/**
 * A client business must never have its hot leads announced to us.
 *
 * An agency creates a client org with a name and nothing else. That org has no
 * users at all, so in alertSalesperson the rep → admin → env chain falls all the
 * way through, and resolveOwnerWhatsappNumber falls back to whatever envDefault
 * it was handed. Every pipeline step handed it env.OWNER_WHATSAPP_NUMBER. So a
 * client whose owner number the agency had not filled in yet would have its HOT
 * lead alert sent — from that client's own connected WhatsApp number — to
 * whoever operates Velolead, and the client would never hear about the lead.
 *
 * Failing closed is the alternative the callers already implement: they write a
 * FAILED event against the lead, so it sits visibly stuck instead of silently
 * going to a stranger.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ownerWhatsappEnvDefault, ownerAlertEmailEnvDefault } from "@/core/org/ownerEnvFallback";

function withNodeEnv<T>(value: string, fn: () => T): T {
  const previous = process.env.NODE_ENV;
  // NODE_ENV is readonly in the Node types but writable at runtime; the helper
  // reads it per call, which is exactly what makes this testable.
  (process.env as Record<string, string | undefined>).NODE_ENV = value;
  try {
    return fn();
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = previous;
  }
}

test("in production there is no deployment-wide owner to fall back to", () => {
  assert.equal(withNodeEnv("production", ownerWhatsappEnvDefault), "");
  assert.equal(withNodeEnv("production", ownerAlertEmailEnvDefault), "");
});

test("outside production the fallback still works, so local testing is unchanged", () => {
  // Whatever .env.local holds, the point is that the production branch is the
  // only one that blanks it — not that a value is configured on this machine.
  const devPhone = withNodeEnv("development", ownerWhatsappEnvDefault);
  const devEmail = withNodeEnv("development", ownerAlertEmailEnvDefault);
  assert.equal(typeof devPhone, "string");
  assert.equal(typeof devEmail, "string");
  assert.equal(withNodeEnv("test", ownerWhatsappEnvDefault), devPhone);
});

test("no pipeline step reaches for the raw env value again", () => {
  const roots = ["src/core/pipeline", "src/core/org"];
  const offences: string[] = [];

  for (const root of roots) {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return walk(full);
        return name.endsWith(".ts") ? [full] : [];
      });

    for (const file of walk(join(process.cwd(), root))) {
      if (file.endsWith("ownerEnvFallback.ts")) continue; // the one place it is read
      const src = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
      for (const raw of ["env.OWNER_WHATSAPP_NUMBER", "env.SALESPERSON_ALERT_EMAIL"]) {
        if (src.includes(raw)) offences.push(`${file.replace(process.cwd(), "")} — ${raw}`);
      }
    }
  }

  assert.deepEqual(
    offences, [],
    `these read the deployment-wide owner directly instead of the guarded helper:\n${offences.join("\n")}`,
  );
});
