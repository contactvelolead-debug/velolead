/**
 * pg-boss job handler: "screen-inbound".
 *
 * Runs for a WhatsApp message from a number we have no lead for. Decides whether
 * the sender is plausibly a customer of THIS business before the pipeline sends
 * anything, so a relative's "how are you" never receives a sales template.
 *
 * ── Why this runs in the worker, not the webhook ─────────────────────────────
 * Screening needs an LLM call. The inbound webhook has a <2s budget and must
 * never do slow work (CLAUDE.md's reliability contract), so the route enqueues
 * this job and returns 200 immediately.
 *
 * ── What happens either way ──────────────────────────────────────────────────
 * BOTH outcomes create the Lead. Nothing is ever dropped — a screened-out
 * message is still visible, searchable and convertible in the dashboard. The
 * only thing withheld is the AUTOMATIC reply:
 *
 *   isLead        → ingest exactly as before: template, qualify, alert, follow-ups
 *   not a lead    → ingest with screenedOut, so handleNewLead records why and
 *                   stops before any send; owner gets a quiet WhatsApp notice
 */
import { db } from "@/db/prisma";
import { ingestLead } from "@/core/leads/ingestLead";
import { saveReply } from "@/core/leads/saveReply";
import { normalizeWhatsAppInboundLead } from "@/sources/whatsapp/whatsappInboundSource";
import type { WhatsAppReferral } from "@/sources/whatsapp/whatsappInboundSource";
import { screenInboundMessage } from "@/ai/inboundScreener";
import { loadBusinessKnowledge } from "@/core/org/loadBusinessKnowledge";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import { resolveOwnerAlertPhone } from "@/core/org/ownerNotify";
import { ownerWhatsappEnvDefault } from "@/core/org/ownerEnvFallback";
import { sendWAText } from "@/messaging/whatsapp/sendWaText";
import { getLeadUsage } from "@/core/billing/usage";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { ScreenInboundPayload } from "@/queue/jobs";
import { reportError } from "@/lib/reportError";

export async function screenInbound({
  orgId,
  fromPhone,
  text,
  senderName,
  providerMessageId,
  referral,
}: ScreenInboundPayload): Promise<void> {
  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { id: true, name: true, config: true },
  });
  if (!org) {
    // This job payload holds the ONLY copy of the inbound message — it has not
    // been persisted yet. With no org there is nowhere to write it, so escalate
    // with the sender, which is the only way it can still be followed up by hand.
    reportError(new Error("screenInbound: org not found"), {
      job: "screen-inbound", orgId,
      alert: "inbound-message-unhoused",
      impact: "An inbound WhatsApp message could not be stored because its organisation no longer exists.",
    });
    return;
  }

  // ── Spend gate ────────────────────────────────────────────────────────────
  // Screening is a billed Claude call. An org with no active subscription spends
  // ZERO here, exactly like handleNewLead and qualifyLead. We still INGEST the
  // lead (never dropped) — handleNewLead will pause it for billing anyway.
  const usage = await getLeadUsage(orgId);
  if (usage.billingBlocked) {
    await ingest(org.id, fromPhone, text, senderName, providerMessageId, referral, false);
    logger.info({ orgId }, "screenInbound: outreach paused (no active subscription) — ingested unscreened");
    return;
  }

  const knowledge = await loadBusinessKnowledge(org);
  const verdict   = await screenInboundMessage(text, knowledge, senderName);

  const { leadId, duplicate } = await ingest(
    org.id, fromPhone, text, senderName, providerMessageId, referral, !verdict.isLead,
  );

  // Store what they actually said, either way. For a real lead this also enqueues
  // qualification; for a screened-out message we keep the text visible (so a wrong
  // verdict is recoverable in one click) but spend nothing classifying it.
  await saveReply({
    leadId,
    orgId:            org.id,
    channel:          "whatsapp",
    body:             text,
    channelMessageId: providerMessageId ?? undefined,
    skipQualify:      !verdict.isLead,
  });

  if (verdict.isLead) {
    logger.info(
      { orgId, leadId, duplicate, decided: verdict.decided },
      "screenInbound: treated as a lead — full pipeline",
    );
    return;
  }

  logger.info(
    { orgId, leadId, reason: verdict.reason },
    "screenInbound: not a sales enquiry — no auto-reply sent",
  );

  // Duplicate deliveries must not re-notify the owner for the same message.
  if (!duplicate) await notifyOwnerOfNonEnquiry(org.id, org.config, leadId, senderName, text);
}

/** Ingest via the one universal spine; `screenedOut` decides whether we message. */
function ingest(
  orgId: string,
  fromPhone: string,
  text: string,
  senderName: string | null | undefined,
  providerMessageId: string | null | undefined,
  referral: WhatsAppReferral | null | undefined,
  screenedOut: boolean,
) {
  return ingestLead(
    normalizeWhatsAppInboundLead({
      orgId, fromPhone, text, senderName, providerMessageId, referral, screenedOut,
    }),
  );
}

/**
 * Quiet heads-up to the owner that a non-enquiry arrived, so a wrong verdict is
 * visible within minutes instead of whenever they next open the dashboard.
 *
 * Best-effort and free-form: it only lands while the owner's own 24-hour
 * WhatsApp window is open (i.e. they have messaged the business number
 * recently). Outside that window WhatsApp requires a pre-approved template, so
 * the send is skipped rather than failing loudly — the lead is in the dashboard
 * either way. A dedicated approved template would make this always-deliverable.
 */
async function notifyOwnerOfNonEnquiry(
  orgId: string,
  orgConfig: unknown,
  leadId: string,
  senderName: string | null | undefined,
  text: string,
): Promise<void> {
  const waCreds    = await getOrgWhatsAppCreds(orgId);
  // Null when unset OR when it is the business number itself (undeliverable).
  const ownerPhone = resolveOwnerAlertPhone(orgConfig, ownerWhatsappEnvDefault(), waCreds);
  if (!ownerPhone) return;
  const who     = senderName?.trim() || "Someone";
  const snippet = text.trim().slice(0, 80) + (text.trim().length > 80 ? "…" : "");
  const appUrl  = env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");

  const body =
    `📩 ${who} messaged your business number — this didn't look like a sales enquiry, ` +
    `so no auto-reply was sent.\n\n"${snippet}"\n\n` +
    `If they are a customer, open and reply: ${appUrl}/leads/${leadId}`;

  const sent = await sendWAText(ownerPhone, body, waCreds);
  if (!sent) {
    logger.info(
      { orgId, leadId },
      "screenInbound: owner notice not delivered (24h window closed) — lead still visible in dashboard",
    );
  }
}
