import PgBoss from "pg-boss";
import { env } from "@/lib/env";
import { retryableStart } from "@/queue/retryableStart";

declare global {
  // eslint-disable-next-line no-var
  var _boss: PgBoss | undefined;
  // eslint-disable-next-line no-var
  var _bossReady: PromiseLike<void> | undefined;
}

function makeBoss(): PgBoss {
  // Retention keeps the hot `job` table small at scale (audit: ~6 jobs/lead).
  // Completed jobs are archived after 1h and purged after 2 days.
  const b = new PgBoss({
    connectionString:            env.DATABASE_URL,
    archiveCompletedAfterSeconds: 3600, // 1 hour
    deleteAfterDays:              2,
    // Default for every job sent. A job whose worker died is only retried once this
    // passes, so at the default 15 minutes a lead waited that long for its first
    // message. The slowest handlers are bounded by 15s LLM and fetch timeouts, and
    // cron jobs hold an advisory lock, so a slow one cannot run twice at once.
    expireInMinutes:              5,
  });
  b.on("error", (err) => console.error("[pg-boss]", err));
  return b;
}

// One instance per process. Survives Next.js hot-reloads in dev because
// globalThis persists across module re-evaluations.
export const boss: PgBoss =
  globalThis._boss ?? (globalThis._boss = makeBoss());

// start() creates the pg-boss schema tables and launches maintenance workers.
// We call it at module load and every caller just does `await bossReady` — free
// after the first success. A failed start is retried by the next caller: this used
// to be one stored promise, so a database blip at boot failed every lead until the
// process was restarted, long after the database had come back.
if (!globalThis._bossReady) {
  globalThis._bossReady = retryableStart(() => boss.start());
}
export const bossReady: PromiseLike<void> = globalThis._bossReady;
