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
import { normalizePhone } from "@/core/leads/normalizePhone";
import { phoneVariants } from "@/core/leads/findLead";

// ── What counts as "stop" ──────────────────────────────────────────────────
// Two lists, because two different mistakes are possible and they are not
// symmetrical:
//
//   MISSING an opt-out  → we keep messaging someone who asked us to stop. They
//                         tap Report, and a sustained report rate degrades the
//                         org's WhatsApp quality rating — the number is their
//                         real business line, so this is the expensive mistake.
//   FALSE opt-out       → a genuine buyer is silently suppressed forever. The
//                         owner never learns why the lead went quiet.
//
// So phrases that can only mean "stop" are matched as a PREFIX (anything after
// them is elaboration), while bare words that are ordinary vocabulary in a sales
// conversation only count when they are the WHOLE message.
//
// English + common Hinglish. An optional "please/pls/plz/kripya" is allowed in
// front, because that is how most people actually phrase it.
const STOP_PREFIX_RE =
  /^\s*(?:(?:please|pls|plz|kripya)\s+)?(?:stop(?!\s+(?:by|at|over|in)\b)|unsubscribe|unsub|opt[\s-]?out|remove\s+me|do(?:n'?t|\s+not)\s+(?:message|msg|contact|call|send|text|whatsapp|disturb|ping)|band\s?(?:karo|kro|kar\s?do)|mat\s?(?:bhejo|bhejna|bhejiye|karo|kro))\b/i;

// "message mat karo" says the thing first and the verb last, so the prefix list above
// missed it. "call" is left out on purpose: on a WhatsApp product, "call mat karo,
// yahin batao" is a buyer choosing this channel, and suppressing them loses the lead.
//
// "na" and "nahi" need the word "message" (or similar) in front. Alone, "nahi karna
// abhi" is a buyer saying not yet, and an opt-out is permanent.
const STOP_HINGLISH_RE =
  /^\s*(?:(?:please|pls|plz|kripya|ab|mujhe|muje|hume|humein|hamein|aage\s+se)\s+)*(?:(?:koi\s+)?(?:messages?|msgs?|sms|whatsapp|contact|disturb|pareshan|tang)\s+(?:mat|band|na|nahi)\s?(?:bhejo|bhejna|bhejiye|karo|kro|kariye|kijiye|karna|kar\s?do)|(?:mat|band)\s?(?:bhejo|bhejna|bhejiye|karo|kro|kar\s?do))\b/i;

// The same requests in Devanagari. \b does not work on these letters, so none is used.
const STOP_DEVANAGARI_RE =
  /^\s*(?:(?:कृपया|अब|मुझे|हमें)\s+)*(?:(?:कोई\s+)?(?:मैसेज|मेसेज|संदेश|व्हाट्सएप)\s+(?:मत|बंद|ना|नहीं)\s*(?:भेजो|भेजें|भेजिए|भेजना|करो|करें|कीजिए|करना|कर\s*दो)|(?:मत|बंद)\s*(?:भेजो|भेजें|भेजिए|करो|करें|कीजिए|कर\s*दो))/;

// "cancel" and "block" are NOT prefixes. In this product's own conversations
// "cancel my appointment" is a booking action and "block 5 mein flat hai" is a
// real-estate buyer describing what they want — matching either as a prefix
// suppresses a live lead for good. As a whole message they are the standard
// opt-out words, so they are honoured there.
const STOP_EXACT_RE = /^\s*(?:cancel|block(?:\s+(?:me|us))?)\s*[.!]*\s*$/i;

/** True when the lead's message is a request to stop being contacted. */
export function isStopMessage(text: string): boolean {
  const t = text.trim();
  return STOP_PREFIX_RE.test(t) || STOP_EXACT_RE.test(t) || STOP_HINGLISH_RE.test(t) || STOP_DEVANAGARI_RE.test(t);
}

/** True when this org has suppressed this phone (the lead asked to stop). */
export async function isOptedOut(orgId: string, phone: string | null | undefined): Promise<boolean> {
  if (!phone) return false;
  // Every stored form, not one exact string. A STOP from an unknown number used to
  // be saved as 9198… while its later lead was +9198…, so the lookup missed and the
  // person who said STOP got a template. Rows saved that way still exist, so
  // normalising new writes alone would not protect them.
  const variants = phoneVariants(phone);
  if (variants.length === 0) return false;
  const row = await db.optOut.findFirst({
    where:  { orgId, phone: { in: variants } },
    select: { id: true },
  });
  return row !== null;
}

/** Add a phone to the org's suppression list (idempotent — safe to call repeatedly). */
export async function addOptOut(orgId: string, rawPhone: string, reason = "stop_keyword"): Promise<void> {
  const phone = normalizePhone(rawPhone) ?? rawPhone;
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
