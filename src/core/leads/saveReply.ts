/**
 * Shared handler for any inbound lead reply (WA, SMS, email).
 *
 * Reliability contract: called inside the webhook handler BEFORE returning 200.
 * All DB writes are fast. The slow work (Claude classification) is enqueued.
 *
 * Idempotency: a duplicate delivery from the channel provider will create a
 * duplicate Message row (acceptable — the AI sees extra context but doesn't break).
 * If channelMessageId is stored in Message.metadata, the dashboard can de-duplicate.
 */
import { db } from "@/db/prisma";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES } from "@/queue/jobs";
import { logger } from "@/lib/logger";

/**
 * How long one lead's rapid-fire messages are treated as a single turn. Long
 * enough to absorb a burst of typing, short enough that a lead who pauses and
 * then adds one more line is still answered promptly.
 */
const SINGLETON_WINDOW_SECONDS = 15;

export async function saveReply({
  leadId,
  orgId,
  channel,
  body,
  channelMessageId,
  skipQualify = false,
}: {
  leadId:            string;
  orgId:             string;
  channel:           string;  // "whatsapp" | "sms" | "email"
  body:              string;
  channelMessageId?: string;
  /** Store the message but do NOT run AI qualification. Used when the inbound
   *  screener judged the sender not to be a customer: we keep the message
   *  visible so a wrong verdict is recoverable, while spending nothing on it. */
  skipQualify?:      boolean;
}): Promise<void> {
  // Upsert Conversation — created on first outbound, but the lead might reply
  // before the worker processes the initial job (race). Always safe to create.
  const convo = await db.conversation.upsert({
    where:  { leadId },
    update: {},
    create: { orgId, leadId },
  });

  await db.message.create({
    data: {
      orgId,
      conversationId: convo.id,
      direction:      "INBOUND",
      channel,
      body,
      metadata: channelMessageId ? { channelMessageId } : undefined,
    },
  });

  await db.event.create({
    data: {
      orgId,
      leadId,
      type: "REPLY_RECEIVED",
      meta: { channel, length: body.length },
    },
  });

  // Advance status → QUALIFYING (updateMany is idempotent on re-delivery).
  //
  // NEW is included as well as CONTACTED, for two real cases:
  //   • a lead-initiated conversation (Click-to-WhatsApp / wa.me / QR) — we never
  //     sent a first-contact template, so the lead never passed through CONTACTED
  //     and would otherwise sit at NEW while the AI actively converses with them;
  //   • the documented race where a lead replies before the worker runs.
  // Terminal/owner-set statuses (QUALIFIED / CONVERTED / DISQUALIFIED) are untouched.
  await db.lead.updateMany({
    where: { id: leadId, status: { in: ["NEW", "CONTACTED"] } },
    data:  { status: "QUALIFYING" },
  });

  // ── Cancel any pending follow-up steps ────────────────────────────────────
  // The pg-boss jobs will still fire at their scheduled time but sendFollowUp
  // sees cancelledAt IS NOT NULL and skips. No need to cancel the pg-boss jobs.
  const cancelled = await db.followUpStep.updateMany({
    where: { leadId, sentAt: null, cancelledAt: null },
    data:  { cancelledAt: new Date() },
  });

  if (cancelled.count > 0) {
    await db.event.create({
      data: {
        orgId,
        leadId,
        type: "FOLLOW_UP_CANCELLED",
        meta: { cancelledSteps: cancelled.count, reason: "lead_replied", channel },
      },
    });
    logger.info({ leadId, cancelledSteps: cancelled.count }, "Follow-up sequence cancelled — lead replied");
  }

  if (skipQualify) {
    logger.info({ leadId, channel }, "Reply saved — qualification skipped (screened as non-enquiry)");
    return;
  }

  // Enqueue AI classification.
  //
  // The message row is already committed and the lead is already QUALIFYING. If
  // this throws, the caller's webhook answers non-2xx and the provider
  // redelivers, which recovers the lead — at the cost of a duplicate inbound row,
  // since nothing here dedups on channelMessageId. That trade is right (a lead
  // that is never answered is far worse than a repeated line in the transcript),
  // but the failure must not be invisible: without an Event the lead simply sits
  // in QUALIFYING for ever, looking like the AI is thinking.
  try {
    await bossReady;
    await boss.send(JOB_NAMES.QUALIFY_LEAD, { leadId }, {
      retryLimit:   3,
      retryDelay:   15,
      retryBackoff: true,
      // ── One qualification per lead per burst ───────────────────────────────
      // People do not send one tidy message. They send "hi", then "price?",
      // then "kitna hai" within a few seconds, and each one used to enqueue its
      // own job: three Claude classifications, and three separate AI replies
      // landing on the lead's phone one after another. It reads as a broken bot
      // and it bills us three times for one conversation.
      //
      // Deduping is safe because qualifyLead re-reads the WHOLE transcript when
      // it runs — a single job answers all three messages together, which is
      // also the better reply. singletonNextSlot keeps a message that arrives
      // after the window closes: instead of being dropped it is pushed into the
      // next slot, so a lead who keeps typing is still answered. Nothing is lost.
      //
      // The first message of a burst is NOT delayed — it opens the slot and runs
      // immediately, so the under-60-second promise is untouched.
      singletonKey:      leadId,
      singletonSeconds:  SINGLETON_WINDOW_SECONDS,
      singletonNextSlot: true,
    });
  } catch (err) {
    await db.event.create({
      data: {
        orgId, leadId, type: "FAILED",
        meta: { step: "qualify_enqueue", error: String(err) },
      },
    }).catch(() => undefined); // the throw below is what matters
    logger.error({ leadId, channel, err: String(err) }, "saveReply: could not enqueue qualification — rethrowing so the reply is redelivered");
    throw err;
  }

  logger.info({ leadId, channel }, "Reply saved → qualify-lead enqueued");
}
