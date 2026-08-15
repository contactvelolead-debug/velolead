/**
 * Creates the FollowUpStep rows and schedules pg-boss jobs for a lead's
 * follow-up sequence.
 *
 * ── Per-org configuration (store in Organization.config) ──────────────────────
 *
 * {
 *   "followUp": {
 *     "enabled": true,
 *     "maxSteps": 3,
 *     "steps": [
 *       { "delayMinutes": 15 },               // default: 15 min reminder
 *       { "delayMinutes": 60 },               // default: 1 hour
 *       { "delayMinutes": 1440 },             // default: 1 day
 *       { "delayMinutes": 2, "message": "..." } // custom message (optional)
 *     ]
 *   }
 * }
 *
 * For testing, set delayMinutes to 0.5 (30 s), 1, 2 via Prisma Studio.
 *
 * ── Idempotency ───────────────────────────────────────────────────────────────
 * FollowUpStep has @@unique([leadId, step]).
 * If a step row already exists (because scheduleFollowUps was called twice due
 * to a pg-boss retry), the create throws P2002 which is caught and skipped.
 * Safe to call as many times as needed.
 */
import { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES } from "@/queue/jobs";
import { logger } from "@/lib/logger";

// ── EDITABLE: default follow-up windows ───────────────────────────────────────
// Override per-org by setting Organization.config.followUp in Prisma Studio.

interface FollowUpStepConfig {
  delayMinutes: number;
  message?:     string; // null → use the per-step Hinglish template in sendFollowUp
}

export interface OrgFollowUpConfig {
  enabled:  boolean;
  maxSteps: number;
  steps:    FollowUpStepConfig[];
}

export const DEFAULT_FOLLOW_UP: OrgFollowUpConfig = {
  enabled:  true,
  maxSteps: 2,
  steps: [
    { delayMinutes: 15   }, // 15 minutes — gentle nudge
    { delayMinutes: 1440 }, // 1 day — final follow-up
  ],
};

export function resolveFollowUpConfig(orgConfig: unknown): OrgFollowUpConfig {
  const raw = (orgConfig as Record<string, unknown> | null)?.followUp as
    Partial<OrgFollowUpConfig> | undefined;
  if (!raw) return DEFAULT_FOLLOW_UP;
  return {
    enabled:  raw.enabled  ?? DEFAULT_FOLLOW_UP.enabled,
    maxSteps: raw.maxSteps ?? DEFAULT_FOLLOW_UP.maxSteps,
    steps:    raw.steps    ?? DEFAULT_FOLLOW_UP.steps,
  };
}

// ── Main function ─────────────────────────────────────────────────────────────

export async function scheduleFollowUps({
  leadId,
  orgId,
  orgConfig,
  sentAt,
}: {
  leadId:    string;
  orgId:     string;
  orgConfig: unknown; // Organization.config (Prisma.JsonValue | null)
  sentAt:    Date;    // when the initial response was sent — base for all delays
}): Promise<void> {
  const cfg   = resolveFollowUpConfig(orgConfig);
  if (!cfg.enabled || cfg.maxSteps === 0 || cfg.steps.length === 0) return;

  const steps = cfg.steps.slice(0, cfg.maxSteps);
  await bossReady;

  let scheduled = 0;
  for (let i = 0; i < steps.length; i++) {
    const stepCfg = steps[i];
    const fireAt  = new Date(sentAt.getTime() + stepCfg.delayMinutes * 60 * 1000);

    // Create FollowUpStep row — @@unique([leadId, step]) prevents duplicates
    let stepRow: { id: string };
    try {
      stepRow = await db.followUpStep.create({
        data:   { orgId, leadId, step: i, scheduledFor: fireAt },
        select: { id: true },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        // Step already exists (retry / race) — skip
        logger.info({ leadId, step: i }, "scheduleFollowUps: step exists — skip");
        continue;
      }
      throw err;
    }

    // Schedule the pg-boss job with startAfter
    const jobId = await boss.send(
      JOB_NAMES.SEND_FOLLOW_UP,
      { followUpStepId: stepRow.id },
      {
        startAfter:   fireAt,       // job won't be picked up before this time
        retryLimit:   2,
        retryDelay:   60,
        retryBackoff: true,
      }
    );

    if (jobId) {
      await db.followUpStep.update({
        where: { id: stepRow.id },
        data:  { jobId },
      });
    }

    scheduled++;
  }

  if (scheduled === 0) return; // all steps already existed

  await db.event.create({
    data: {
      orgId,
      leadId,
      type: "FOLLOW_UP_SCHEDULED",
      meta: {
        count:   scheduled,
        windows: steps.map((s) => s.delayMinutes),
        baseTime: sentAt.toISOString(),
      },
    },
  });

  logger.info({ leadId, orgId, scheduled }, "Follow-up sequence scheduled");
}
