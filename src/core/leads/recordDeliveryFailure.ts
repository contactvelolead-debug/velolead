/**
 * A provider accepting a message does not mean WhatsApp delivered it. Both webhooks
 * dropped the later "failed" receipt, so a lead on a dead number showed CONTACTED and
 * the owner waited for a reply that could never come.
 *
 * Writes a FAILED event, which the existing contact-issue badge turns into "call this
 * lead". The lead's status is left alone: it was still attempted, and the badge is
 * what tells the owner it did not land.
 */
import { db } from "@/db/prisma";
import { resolveOrgByBusinessNumberKey } from "@/core/org/resolveOrg";
import { failedMetaStatuses } from "@/core/leads/deliveryStatus";
import { logger } from "@/lib/logger";

export async function recordDeliveryFailure({
  orgId,
  messageIds,
  code,
  reason,
}: {
  orgId:      string;
  /** Every id the provider gave for this message; which one we stored varies. */
  messageIds: (string | undefined)[];
  code?:      unknown;
  reason?:    unknown;
}): Promise<void> {
  const ids = messageIds.filter((id): id is string => Boolean(id));
  if (ids.length === 0) return;

  const message = await db.message.findFirst({
    where: {
      orgId, direction: "OUTBOUND",
      OR: ids.map((id) => ({ metadata: { path: ["channelMessageId"], equals: id } })),
    },
    select: { conversation: { select: { leadId: true } } },
  });
  if (!message) {
    // Owner alerts and test sends also fail, and they are not on a lead.
    logger.info({ orgId, ids }, "Delivery failure for a message not on any lead — ignored");
    return;
  }
  const leadId = message.conversation.leadId;

  // Providers redeliver webhooks, and one failure should not stack up events.
  const already = await db.event.findFirst({
    where:  { orgId, leadId, type: "FAILED", meta: { path: ["channelMessageId"], equals: ids[0] } },
    select: { id: true },
  });
  if (already) return;

  await db.event.create({
    data: {
      orgId, leadId, type: "FAILED",
      meta: {
        reason:           "delivery_failed",
        channelMessageId: ids[0],
        code:             typeof code === "number" || typeof code === "string" ? code : null,
        providerReason:   typeof reason === "string" ? reason.slice(0, 300) : null,
      },
    },
  });
  logger.warn({ orgId, leadId, code }, "WhatsApp could not deliver a message to this lead");
}

/** Meta receipts carry no org: the receiving number names it, and fails closed. */
export async function recordMetaDeliveryFailures(
  phoneNumberId: string | undefined,
  statuses: unknown[],
): Promise<void> {
  const failed = failedMetaStatuses(statuses);
  if (failed.length === 0) return;

  const org = await resolveOrgByBusinessNumberKey(phoneNumberId);
  if (!org) return;

  for (const f of failed) {
    await recordDeliveryFailure({ orgId: org.id, messageIds: [f.id], code: f.code, reason: f.reason });
  }
}
