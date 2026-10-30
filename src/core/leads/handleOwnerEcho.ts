/**
 * An "echo" — a message the business sent to a customer from the WhatsApp
 * Business app on its phone (or a linked device), on a number connected in
 * coexistence mode. Meta delivers these on the `smb_message_echoes` webhook
 * field; the message carries `to` (the customer) as well as `from` (the business).
 *
 * This is the owner talking to a lead by hand. It is recorded on the lead's
 * conversation and pauses the AI on that lead (humanTakeover.ts).
 *
 * It must NEVER be treated as an inbound message. `from` is the business number,
 * so routing it through handleInboundMessage would match the owner-command or
 * screening paths, and an echo is not a customer saying anything. Provider
 * guidance is explicit: keep echoes out of auto-reply, opt-out and bot logic.
 *
 * Webhook-path rules hold: database work only, no LLM, no send. Fails closed — an
 * unresolvable business number or a recipient who is not a lead is ignored, and
 * no lead is ever created from an echo (the owner messaging a friend is not one).
 */
import { db } from "@/db/prisma";
import { resolveOrgByBusinessNumberKey } from "@/core/org/resolveOrg";
import { findLeadByPhone } from "@/core/leads/findLead";
import { markHumanTakeover } from "@/core/leads/humanTakeover";
import { echoBody } from "@/core/leads/takeoverMessages";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES } from "@/queue/jobs";
import { logger } from "@/lib/logger";

export interface CanonicalOwnerEcho {
  /** Identifies the tenant — Meta: phone_number_id. */
  businessNumberKey: string | undefined;
  /** The customer the owner wrote to. */
  toPhone:           string;
  /** Text body, or null for media / other types. */
  text:              string | null;
  /** Meta message type ("text", "image", "audio", …). */
  messageType:       string;
  /** wamid — the dedup key; Meta can deliver the same webhook more than once. */
  providerMessageId: string;
}

export async function handleOwnerEcho(echo: CanonicalOwnerEcho): Promise<void> {
  const tenant = await resolveOrgByBusinessNumberKey(echo.businessNumberKey);
  if (!tenant) {
    logger.warn(
      { businessNumberKey: echo.businessNumberKey },
      "Owner echo: no tenant for this business number — ignored (fail closed)",
    );
    return;
  }

  const lead = await findLeadByPhone(echo.toPhone, tenant.id);
  if (!lead) {
    // The owner messaging someone who never enquired. Not ours to record.
    logger.info({ orgId: tenant.id }, "Owner echo: recipient is not a lead — ignored");
    return;
  }

  // Redelivery: the same wamid recorded once only.
  const seen = await db.message.findFirst({
    where:  { orgId: lead.orgId, metadata: { path: ["channelMessageId"], equals: echo.providerMessageId } },
    select: { id: true },
  });
  if (seen) return;

  const convo = await db.conversation.upsert({
    where:  { leadId: lead.id },
    update: {},
    create: { orgId: lead.orgId, leadId: lead.id },
  });
  await db.message.create({
    data: {
      orgId:          lead.orgId,
      conversationId: convo.id,
      direction:      "OUTBOUND",
      channel:        "whatsapp",
      body:           echoBody(echo.text, echo.messageType),
      metadata:       { channelMessageId: echo.providerMessageId, source: "owner_app" },
    },
  });

  // The owner answering by hand IS a first response — start the SLA clock if
  // nothing has yet. Conditional, so a real earlier timestamp is never moved.
  await db.lead.updateMany({
    where: { id: lead.id, orgId: lead.orgId, firstResponseAt: null },
    data:  { firstResponseAt: new Date() },
  });

  const pausedNow = await markHumanTakeover({ orgId: lead.orgId, leadId: lead.id, via: "whatsapp_app" });

  // Tell the owner on WhatsApp — they are on their phone, not the dashboard. A
  // send is slow work, so it is queued, never done in this webhook path. Only on
  // the FIRST reply of a takeover: one notice, not one per message.
  if (pausedNow) {
    try {
      await bossReady;
      await boss.send(JOB_NAMES.TAKEOVER_NOTICE, { leadId: lead.id }, { retryLimit: 2, retryDelay: 30 });
    } catch (err) {
      // Best-effort: the echo is recorded and the AI is paused either way, and a
      // non-2xx here would only make Meta redeliver an echo we have already saved.
      logger.error({ leadId: lead.id, err: String(err) }, "Owner echo: could not queue the takeover notice");
    }
  }
}
