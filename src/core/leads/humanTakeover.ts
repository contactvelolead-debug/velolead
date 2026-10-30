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

/** How the AI was handed back. Recorded on the AI_RESUMED event. */
export type ResumeSource = "dashboard" | "owner_command" | "auto_hand_back";

/** Hand the conversation back to the AI. Returns true when it was paused. */
export async function resumeAi({
  orgId,
  leadId,
  by = "dashboard",
  waitedMinutes,
}: {
  orgId:          string;
  leadId:         string;
  by?:            ResumeSource;
  /** Set by the safety net: how long the customer waited unanswered. */
  waitedMinutes?: number;
}): Promise<boolean> {
  const resumed = await db.lead.updateMany({
    where: { id: leadId, orgId, aiPausedAt: { not: null } },
    data:  { aiPausedAt: null, aiPausedReason: null },
  });
  if (resumed.count === 0) return false;

  await db.event.create({
    data: {
      orgId, leadId, type: "AI_RESUMED",
      meta: { by, ...(waitedMinutes !== undefined ? { waitedMinutes } : {}) },
    },
  });
  logger.info({ orgId, leadId, by }, "AI resumed on this lead");
  return true;
}

// ── Is the customer waiting on a person? ────────────────────────────────────

interface MessageLike {
  direction: string;
  sentAt:    Date;
}

/**
 * When the customer started waiting: the first message of the trailing run of
 * INBOUND messages — i.e. everything they sent after the last thing anyone (AI or
 * person) sent them. null when the last message is ours: nobody is waiting.
 * Pure; `messages` must be in sending order.
 */
export function customerWaitingSince(messages: MessageLike[]): Date | null {
  let since: Date | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].direction !== "INBOUND") break;
    since = messages[i].sentAt;
  }
  return since;
}

/**
 * For each PAUSED lead in `leadIds`, when its customer started waiting (or null).
 * One batched, org-scoped query — the lists call this for a whole page of leads.
 * Leads that are not paused are absent from the map.
 */
export async function getWaitingSince(
  orgId:   string,
  leadIds: string[],
): Promise<Map<string, Date | null>> {
  const out = new Map<string, Date | null>();
  if (leadIds.length === 0) return out;

  const paused = await db.lead.findMany({
    where:  { orgId, id: { in: leadIds }, aiPausedAt: { not: null } },
    select: { id: true },
  });
  if (paused.length === 0) return out;

  const messages = await db.message.findMany({
    where:   { orgId, conversation: { leadId: { in: paused.map((p) => p.id) } } },
    orderBy: { sentAt: "asc" },
    select:  { direction: true, sentAt: true, conversation: { select: { leadId: true } } },
  });

  const byLead = new Map<string, MessageLike[]>();
  for (const m of messages) {
    const list = byLead.get(m.conversation.leadId) ?? [];
    list.push(m);
    byLead.set(m.conversation.leadId, list);
  }
  for (const p of paused) out.set(p.id, customerWaitingSince(byLead.get(p.id) ?? []));
  return out;
}

// ── The owner's WhatsApp side of a takeover ─────────────────────────────────

/**
 * Remember the WhatsApp id of the "AI paused for X" notice we sent the owner, on
 * the lead's latest HUMAN_TAKEOVER event — so when they QUOTE that notice and
 * reply "ai on", findPausedLeadForOwner knows exactly which lead they mean.
 */
export async function recordTakeoverNotice(orgId: string, leadId: string, ownerWaMessageId: string): Promise<void> {
  const ev = await db.event.findFirst({
    where:   { orgId, leadId, type: "HUMAN_TAKEOVER" },
    orderBy: { createdAt: "desc" },
    select:  { id: true, meta: true },
  });
  if (!ev) return;
  const meta = ev.meta && typeof ev.meta === "object" && !Array.isArray(ev.meta)
    ? (ev.meta as Record<string, unknown>)
    : {};
  await db.event.update({ where: { id: ev.id }, data: { meta: { ...meta, ownerWaMessageId } } });
}

/** How far back an unquoted "ai on" may reach for the most recently paused lead. */
const RESUME_FALLBACK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Which paused lead an owner's "ai on" means: the one whose pause notice they
 * quoted, else their most recently paused lead (within a week). Org-scoped.
 */
export async function findPausedLeadForOwner(
  orgId: string,
  contextWaId: string | undefined,
): Promise<{ id: string; name: string | null } | null> {
  if (contextWaId) {
    const ev = await db.event.findFirst({
      where:  { orgId, type: "HUMAN_TAKEOVER", meta: { path: ["ownerWaMessageId"], equals: contextWaId } },
      select: { leadId: true },
    });
    if (ev) {
      const lead = await db.lead.findFirst({
        where:  { id: ev.leadId, orgId, aiPausedAt: { not: null } },
        select: { id: true, name: true },
      });
      if (lead) return lead;
    }
  }
  return db.lead.findFirst({
    where:   { orgId, aiPausedAt: { gte: new Date(Date.now() - RESUME_FALLBACK_WINDOW_MS) } },
    orderBy: { aiPausedAt: "desc" },
    select:  { id: true, name: true },
  });
}
