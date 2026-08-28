/**
 * Per-org WhatsApp opt-out (suppression) list.
 *
 * When a lead replies STOP / unsubscribe, we add their phone here and NEVER message
 * that number again for this org. This protects the org's WhatsApp number from spam
 * reports — even 1–2% of leads tapping "Report" can get the number banned by Meta.
 *
 * Every outbound message TO A LEAD (first template, AI reply, follow-up, manual
 * compose) checks isOptedOut() first. Owner alerts are NOT affected (they go to the
 * owner, not the lead).
 */
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";

// "Stop messaging me" keywords — English + common Hinglish, matched at the start.
const STOP_RE =
  /^\s*(stop|unsubscribe|unsub|cancel|opt[\s-]?out|block|remove me|do ?n'?t message|band ?(karo|kro|kar do)|mat ?(bhejo|bhejna|karo))\b/i;

/** True when the lead's message is a request to stop being contacted. */
export function isStopMessage(text: string): boolean {
  return STOP_RE.test(text.trim());
}

/** True when this org has suppressed this phone (the lead asked to stop). */
export async function isOptedOut(orgId: string, phone: string | null | undefined): Promise<boolean> {
  if (!phone) return false;
  const row = await db.optOut.findUnique({
    where:  { orgId_phone: { orgId, phone } },
    select: { id: true },
  });
  return row !== null;
}

/** Add a phone to the org's suppression list (idempotent — safe to call repeatedly). */
export async function addOptOut(orgId: string, phone: string, reason = "stop_keyword"): Promise<void> {
  try {
    await db.optOut.upsert({
      where:  { orgId_phone: { orgId, phone } },
      update: {},
      create: { orgId, phone, reason },
    });
    logger.info({ orgId, phone, reason }, "optOut: phone suppressed — no further messages to this lead");
  } catch (err) {
    // RETHROW. Swallowing this was the worst kind of silent failure in the whole
    // pipeline: the caller believed the suppression was recorded, so the webhook
    // acknowledged the STOP and the provider never resent it — and the next
    // outbound message went to somebody who had explicitly asked us to stop.
    // That is a WhatsApp policy breach, and the blocks it earns degrade the
    // number's quality rating for every other lead on it.
    //
    // Throwing makes the inbound webhook answer non-2xx, so the provider
    // redelivers the STOP and the suppression is recorded on the retry. A
    // duplicate STOP is harmless — the upsert is idempotent.
    logger.error({ orgId, phone, err: String(err) }, "optOut: failed to record suppression — rethrowing so the STOP is redelivered");
    throw err;
  }
}
