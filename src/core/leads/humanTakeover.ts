/**
 * Human takeover — the AI steps back the moment a person replies to a lead.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 * An owner on a coexistence number sees every lead chat in their WhatsApp
 * Business app and naturally answers from there. Velolead never saw those
 * replies, so the AI kept answering too: the customer got two voices, the AI
 * contradicted what the owner had just said, and the dashboard showed half the
 * conversation. The same was true of a reply typed in the dashboard or relayed
 * through WhatsApp. The standard pattern is a handover: when a person speaks,
 * the bot pauses on THAT conversation until the person hands it back.
 *
 * ── What "paused" means ──────────────────────────────────────────────────────
 * Lead.aiPausedAt is set (NULL = AI active). While it is set:
 *   • qualifyLead saves nothing new itself and makes no Claude call — no
 *     classification, no AI reply, no slot offer (the lead's messages are still
 *     stored by saveReply, so the owner sees them);
 *   • sendFollowUp sends no reminder, and pending steps are cancelled here;
 *   • nudgeOwner stops re-pinging — the owner is already talking to them.
 * Reminders for an appointment that is ALREADY confirmed still go out: the owner
 * authorised that booking, and cancelling it is a deliberate "cancel" command.
 *
 * The owner resumes from the lead page ("Let AI continue"), which clears the
 * flag. Both transitions write an Event so the lead's history shows them.
 *
 * Every write is scoped by orgId as well as leadId, and the pause is set only if
 * not already set, so a burst of replies records ONE takeover.
 */
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";

/** Where the human reply came from. Stored as Lead.aiPausedReason. */
export type TakeoverSource = "whatsapp_app" | "dashboard" | "owner_relay";

export function isAiPaused(lead: { aiPausedAt?: Date | null }): boolean {
  // Loose on purpose: a row read without the column (undefined) must mean
  // "AI active", never "paused" — a wrong true would silence every lead.
  return lead.aiPausedAt != null;
}

/**
 * Pause the AI on this lead because a person replied. Returns true when this call
 * did the pausing (false when it was already paused or the lead is not in orgId).
 */
export async function markHumanTakeover({
  orgId,
  leadId,
  via,
}: {
  orgId:  string;
  leadId: string;
  via:    TakeoverSource;
}): Promise<boolean> {
  const paused = await db.lead.updateMany({
    where: { id: leadId, orgId, aiPausedAt: null },
    data:  { aiPausedAt: new Date(), aiPausedReason: via },
  });
  if (paused.count === 0) return false;

  await db.event.create({
    data: { orgId, leadId, type: "HUMAN_TAKEOVER", meta: { via } },
  });

  // A person is now talking to them — an automated "just checking in" on top of
  // that reads as a bot that is not listening.
  const cancelled = await db.followUpStep.updateMany({
    where: { orgId, leadId, sentAt: null, cancelledAt: null },
    data:  { cancelledAt: new Date() },
  });
  if (cancelled.count > 0) {
    await db.event.create({
      data: {
        orgId, leadId, type: "FOLLOW_UP_CANCELLED",
        meta: { cancelledSteps: cancelled.count, reason: "human_takeover", via },
      },
    });
  }

  logger.info({ orgId, leadId, via }, "Human takeover — AI paused on this lead");
  return true;
}

/** Hand the conversation back to the AI. Returns true when it was paused. */
export async function resumeAi({ orgId, leadId }: { orgId: string; leadId: string }): Promise<boolean> {
  const resumed = await db.lead.updateMany({
    where: { id: leadId, orgId, aiPausedAt: { not: null } },
    data:  { aiPausedAt: null, aiPausedReason: null },
  });
  if (resumed.count === 0) return false;

  await db.event.create({ data: { orgId, leadId, type: "AI_RESUMED" } });
  logger.info({ orgId, leadId }, "AI resumed on this lead");
  return true;
}
