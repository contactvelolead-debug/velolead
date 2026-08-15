/**
 * Test for getLeadTrend (daily lead counts for the dashboard trend chart).
 *
 * Mirrors orgStats.equiv.test.ts: runs against the real database inside an
 * interactive transaction that is ALWAYS rolled back — seeds a throwaway org
 * with leads spread across several days (plus out-of-window and other-org
 * noise), asserts the per-day counts, then throws a sentinel to undo it all.
 *
 * Requires DATABASE_URL (loaded via --env-file in the npm script).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { db } from "@/db/prisma";
import { getLeadTrend, type LeadTrendPoint } from "@/core/analytics/leadTrend";

const FROM = new Date("2026-02-01T00:00:00.000Z");
const TO = new Date("2026-02-28T23:59:59.999Z");
const at = (iso: string) => new Date(iso);

test("getLeadTrend: per-day counts, org-scoped, gaps absent", async () => {
  let assertionError: unknown = null;
  const ROLLBACK = Symbol("rollback");

  try {
    await db.$transaction(
      async (tx) => {
        const org = await tx.organization.create({ data: { name: "TrendTest Org" } });

        // Mid-day UTC timestamps so the calendar date is stable regardless of
        // the DB session timezone (10:00Z is the same date in UTC and IST).
        const seed = [
          { c: at("2026-02-02T10:00:00Z"), status: "NEW" },
          { c: at("2026-02-02T11:00:00Z"), status: "CONVERTED" },
          { c: at("2026-02-03T10:00:00Z"), status: "QUALIFYING" },
          // 2026-02-04 intentionally empty — must be ABSENT, not zero
          { c: at("2026-02-05T10:00:00Z"), status: "CONVERTED" },
          { c: at("2026-02-05T11:00:00Z"), status: "CONVERTED" },
          { c: at("2026-02-05T12:00:00Z"), status: "DISQUALIFIED" },
        ] as const;
        for (const s of seed) {
          await tx.lead.create({
            data: { orgId: org.id, status: s.status, createdAt: s.c, rawPayload: {} },
          });
        }

        // ── Noise that must be EXCLUDED ─────────────────────────────────────
        // (a) Same org, outside the date window.
        await tx.lead.create({
          data: { orgId: org.id, status: "CONVERTED", createdAt: at("2026-01-15T10:00:00Z"), rawPayload: {} },
        });
        // (b) A different org, inside the window → proves org scoping.
        const otherOrg = await tx.organization.create({ data: { name: "Other Trend Org" } });
        await tx.lead.create({
          data: { orgId: otherOrg.id, status: "CONVERTED", createdAt: at("2026-02-02T10:00:00Z"), rawPayload: {} },
        });

        const points = await getLeadTrend(org.id, FROM, TO, tx);

        const expected: LeadTrendPoint[] = [
          { date: "2026-02-02", leads: 2, converted: 1 },
          { date: "2026-02-03", leads: 1, converted: 0 },
          { date: "2026-02-05", leads: 3, converted: 2 },
        ];

        try {
          assert.deepStrictEqual(points, expected);
        } catch (e) {
          assertionError = e; // capture; we still want to roll back
        }

        throw ROLLBACK; // undo every seeded row — nothing persists
      },
      { timeout: 30_000, maxWait: 30_000 },
    );
  } catch (e) {
    if (e !== ROLLBACK) throw e; // a real DB/transaction error
  } finally {
    await db.$disconnect();
  }

  if (assertionError) throw assertionError;
});
