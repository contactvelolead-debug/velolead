import PgBoss from "pg-boss";
import { env } from "@/lib/env";

declare global {
  // eslint-disable-next-line no-var
  var _boss: PgBoss | undefined;
  // eslint-disable-next-line no-var
  var _bossReady: Promise<void> | undefined;
}

function makeBoss(): PgBoss {
  // Retention keeps the hot `job` table small at scale (audit: ~6 jobs/lead).
  // Completed jobs are archived after 1h and purged after 2 days.
  const b = new PgBoss({
    connectionString:            env.DATABASE_URL,
    archiveCompletedAfterSeconds: 3600, // 1 hour
    deleteAfterDays:              2,
  });
  b.on("error", (err) => console.error("[pg-boss]", err));
  return b;
}

// One instance per process. Survives Next.js hot-reloads in dev because
// globalThis persists across module re-evaluations.
export const boss: PgBoss =
  globalThis._boss ?? (globalThis._boss = makeBoss());

// start() creates the pg-boss schema tables and launches maintenance workers.
// We call it once at module load and share the resolved promise so every
// caller just does `await bossReady` — free after the first request.
if (!globalThis._bossReady) {
  globalThis._bossReady = boss.start().then(() => void 0);
}
export const bossReady: Promise<void> = globalThis._bossReady;
