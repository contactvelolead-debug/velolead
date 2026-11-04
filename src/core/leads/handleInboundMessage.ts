/**
 * Provider-agnostic inbound WhatsApp message handler.
 *
 * Every WhatsApp provider (Meta Cloud API, Gupshup, …) maps its own webhook payload
 * to the CANONICAL shape below, then calls this one handler. It owns ALL the inbound
 * business logic — tenant resolution, STOP gate, owner-command vs lead-reply routing,
 * save + enqueue — so behaviour is identical no matter which provider delivered it.
 *
 * Reliability contract (CLAUDE.md): runs inside the webhook BEFORE the 200; every DB
 * write is fast and the only slow work (Claude qualify) is enqueued, never inline.
 *
 * Multi-tenant correctness: the tenant org is resolved from the business number key
 * BEFORE any lead lookup. When it can't be resolved we FAIL CLOSED (drop + log)
 * rather than guess across orgs — except behind the explicit dev-only
 * ALLOW_CROSS_ORG_INBOUND_FALLBACK flag (OFF in production).
 */
import { saveReply } from "@/core/leads/saveReply";
import {
  findLeadByPhone,
  findLeadByPhoneAcrossOrgs,
  resolveOwnerReplyTarget,
} from "@/core/leads/findLead";
import { isStopMessage, addOptOut } from "@/core/leads/optOut";
import { ingestLead } from "@/core/leads/ingestLead";
import {
  normalizeWhatsAppInboundLead,
  parseWhatsAppReferral,
} from "@/sources/whatsapp/whatsappInboundSource";
import { resolveOrgByBusinessNumberKey, findOrgsByOwnerNumber } from "@/core/org/resolveOrg";
import { normalizeWaNumber } from "@/core/org/ownerNotify";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES, type ProcessOwnerCmdPayload, type ScreenInboundPayload } from "@/queue/jobs";
import { env } from "@/lib/env";
import { db } from "@/db/prisma";
import { logger } from "@/lib/logger";

/**
 * One inbound text message, normalised across providers.
 *   businessNumberKey — identifies the receiving tenant (Meta: phone_number_id;
 *                       Gupshup: app name / source number). undefined ⇒ fail closed.
 *   fromPhone         — sender's WhatsApp number, in the provider's raw format.
 *   text              — the message body (callers pass only text messages).
 *   providerMessageId — the provider's message id (wamid / Gupshup id) for tracking.
 *   contextMessageId  — id of the quoted message, if this is a reply (owner-cmd match).
 */
export interface CanonicalInboundMessage {
  businessNumberKey: string | undefined;
  fromPhone:         string;
  text:              string;
  providerMessageId?: string;
  contextMessageId?:  string;
  /** WhatsApp profile name, when the provider sends it. Names a brand-new lead. */
  senderName?:        string | null;
  /** Raw provider `referral` object (Click-to-WhatsApp attribution), if any. */
  referral?:          unknown;
  /** A voice note, photo or file. `text` is a placeholder the AI must not answer. */
  nonText?:           boolean;
}

export async function handleInboundMessage(msg: CanonicalInboundMessage): Promise<void> {
  // Resolve the tenant org from the business number BEFORE any lead lookup.
  // Non-null only when an org registered this business number/app; in a shared
  // deployment this is null and we disambiguate (or fail closed) per-message.
  const tenantOrg = await resolveOrgByBusinessNumberKey(msg.businessNumberKey);

  const fromPhone      = msg.fromPhone;
  const fromNormalized = normalizeWaNumber(fromPhone);
  const text           = msg.text;

  // ── Owner command ──────────────────────────────────────────────────────────
  // Resolve the org from the sender's per-org owner number first.
  const ownerOrgId = await resolveOwnerOrgId(fromNormalized, tenantOrg?.id);
  if (ownerOrgId) {
    if (msg.nonText) return; // a placeholder is not a command, and must never be relayed

    const target = await resolveOwnerReplyTarget(ownerOrgId, msg.contextMessageId);

    // Every outcome is enqueued — including the ones with no lead. The worker owns
    // replying to the owner (it is the only place allowed to make a slow WhatsApp
    // call), so an unresolvable command still gets a helpful answer instead of the
    // silence that used to leave owners thinking their command was ignored.
    await bossReady;
    await boss.send(JOB_NAMES.PROCESS_OWNER_CMD, {
      orgId:      ownerOrgId,
      leadId:     target.kind === "matched" ? target.leadId : null,
      command:    text,
      ownerPhone: fromPhone,
      ...(msg.contextMessageId ? { contextMessageId: msg.contextMessageId } : {}),
      ...(target.kind === "matched"   ? { matchedBy:  target.matchedBy } : {}),
      ...(target.kind === "ambiguous" ? { candidates: target.candidates } : {}),
    } satisfies ProcessOwnerCmdPayload);

    logger.info(
      { orgId: ownerOrgId, outcome: target.kind, command: text },
      "Owner command enqueued",
    );
    return;
  }

  // ── Lead reply ───────────────────────────────────────────────────────────────
  // When the tenant resolves from the business number, scope the lookup to THAT org
  // only — it can never cross-match. When it does NOT resolve, FAIL CLOSED: drop the
  // message (logged) rather than guess across orgs. Cross-org disambiguation survives
  // only behind the explicit dev flag (OFF in production).
  let lead: Awaited<ReturnType<typeof findLeadByPhone>> = null;
  if (tenantOrg) {
    lead = await findLeadByPhone(fromPhone, tenantOrg.id);
  } else if (env.ALLOW_CROSS_ORG_INBOUND_FALLBACK) {
    lead = await findLeadByPhoneAcrossOrgs(fromPhone); // DEV ONLY — bounded + warned
  } else {
    logger.warn(
      { fromPhone, businessNumberKey: msg.businessNumberKey },
      "WhatsApp reply: no tenant org for this business number — failing closed (no cross-org match)",
    );
    return;
  }

  // ── First contact FROM the lead → create the lead ──────────────────────────
  // Click-to-WhatsApp ads, wa.me links, QR codes, referrals and walk-ins all arrive
  // as a message from a number we've never seen. These are the highest-intent leads
  // in the funnel and used to be dropped here. Only ever done when the tenant org
  // resolved from the business number — we must NEVER invent a lead in a guessed org.
  if (!lead) {
    if (!tenantOrg) {
      logger.warn(
        { fromPhone },
        "WhatsApp inbound: unknown phone and no resolved tenant — not creating a lead (fail closed)",
      );
      return;
    }

    // A first-ever message of "STOP" is an opt-out, not a lead. Record the
    // suppression and create nothing.
    if (isStopMessage(text)) {
      await addOptOut(tenantOrg.id, fromNormalized, "stop_keyword");
      logger.info({ orgId: tenantOrg.id }, "WhatsApp inbound: STOP from unknown number — opted out, no lead created");
      return;
    }

    const referral = parseWhatsAppReferral(msg.referral);

    // ── Click-to-WhatsApp: no screening needed ──────────────────────────────
    // A referral means the conversation started from an ad. That IS a lead by
    // construction, so skip the screener and keep the fast path fast. A voice note
    // skips it too: the screener would only be judging our placeholder, and nothing
    // is sent automatically, so a wrong call costs the owner one look.
    if (referral || msg.nonText) {
      const ingested = await ingestLead(
        normalizeWhatsAppInboundLead({
          orgId:             tenantOrg.id,
          fromPhone,
          text,
          senderName:        msg.senderName,
          providerMessageId: msg.providerMessageId,
          referral,
        }),
      );
      // Read back by ID, not by phone. ingestLead just returned this id, so the
      // row certainly exists; the phone lookup could miss it on a formatting
      // difference or a replica that had not caught up, and the message was then
      // dropped outright — a lead who messaged us first, lost at the last step.
      const created = await db.lead.findUnique({
        where:  { id: ingested.leadId },
        select: { id: true, orgId: true, name: true, phone: true },
      });
      lead = created ?? (await findLeadByPhone(fromPhone, tenantOrg.id));
      if (!lead) {
        logger.error(
          { orgId: tenantOrg.id, leadId: ingested.leadId },
          "WhatsApp inbound: CTWA lead created but could not be re-read — reply not saved",
        );
        return;
      }
      logger.info(
        { orgId: tenantOrg.id, leadId: lead.id, duplicate: ingested.duplicate },
        "WhatsApp inbound: new lead from a Click-to-WhatsApp ad",
      );
    } else {
      // ── Everything else gets screened FIRST ───────────────────────────────
      // A business number also receives relatives, vendors, delivery drivers and
      // wrong numbers. Auto-replying to those drives blocks, and a sustained
      // block rate degrades the number's WhatsApp quality rating — the customer's
      // real business line. Screening needs an LLM call, which must not happen in
      // this <2s webhook path, so hand it to the worker and return.
      //
      // The message travels in the job payload: a Message row cannot exist before
      // its Lead, and a rejected message needs no storage at all.
      await bossReady;
      await boss.send(JOB_NAMES.SCREEN_INBOUND, {
        orgId:             tenantOrg.id,
        fromPhone,
        text,
        senderName:        msg.senderName ?? null,
        providerMessageId: msg.providerMessageId ?? null,
        referral:          null,
      } satisfies ScreenInboundPayload, {
        retryLimit:   3,
        retryDelay:   15,
        retryBackoff: true,
      });

      logger.info(
        { orgId: tenantOrg.id },
        "WhatsApp inbound: unknown sender — queued for screening before any reply",
      );
      return; // screenInbound owns ingestion + saving from here
    }
  }

  // ── Opt-out: lead asked to stop → suppress this number, never message it again
  // (protects the org's WhatsApp number from spam-report bans). Skip saving/qualifying
  // — we don't want to reply to someone who said STOP.
  if (isStopMessage(text)) {
    await addOptOut(lead.orgId, lead.phone ?? fromNormalized, "stop_keyword");
    logger.info({ orgId: lead.orgId, leadId: lead.id }, "Lead opted out (STOP) — suppressed, no further messages");
    return;
  }

  await saveReply({
    leadId:           lead.id,
    orgId:            lead.orgId,
    channel:          "whatsapp",
    body:             text,
    channelMessageId: msg.providerMessageId,
    skipQualify:      msg.nonText,
  });

  if (msg.nonText) {
    await db.event.create({
      data: { orgId: lead.orgId, leadId: lead.id, type: "FAILED", meta: { reason: "non_text_message" } },
    });
  }
}

// ── Org resolution for an owner command ─────────────────────────────────────────
// Owner numbers are personal + per-org, so the sender resolves the org even when
// every tenant shares one WhatsApp business number. env.OWNER_WHATSAPP_NUMBER is a
// last-resort default only: if the sender matches it and no per-org owner is found,
// we resolve the org by the most-recent alert and warn — never a silent guess.

async function resolveOwnerOrgId(
  senderNormalized: string,
  tenantOrgId?: string,
): Promise<string | null> {
  if (!senderNormalized) return null;

  // No tenant ⇒ we do not know which business this message was sent to. Matching
  // the sender against owner numbers across EVERY org would let a forged inbound
  // run owner commands in another customer's account, so production fails closed
  // exactly like the lead-reply path; the cross-org guess survives only behind the
  // dev-only flag. The message then falls through to the lead path, which drops it.
  if (!tenantOrgId && !env.ALLOW_CROSS_ORG_INBOUND_FALLBACK) return null;

  const orgs       = await findOrgsByOwnerNumber(senderNormalized);
  const candidates = tenantOrgId ? orgs.filter((o) => o.id === tenantOrgId) : orgs;

  if (candidates.length === 1) return candidates[0].id;
  if (candidates.length > 1) {
    const chosen = await mostRecentlyAlertedOrg(candidates.map((o) => o.id));
    logger.warn(
      { senderNormalized, orgCount: candidates.length, chosenOrgId: chosen },
      "owner number registered to multiple orgs — choosing most-recently-alerted",
    );
    return chosen ?? candidates[0].id;
  }

  // Last resort: the global env default owner number.
  //
  // Scoped to the resolved tenant, ALWAYS. Without a tenant this used to pick the
  // most-recently-alerted org across the WHOLE database, so a deployment that set
  // OWNER_WHATSAPP_NUMBER could route one customer's owner command — "won",
  // "lost", "snooze" — onto a completely different customer's lead. Nothing in
  // the env schema stops that number being set in production.
  //
  // If the business number did not resolve a tenant we simply do not know whose
  // owner this is, and guessing is the one thing multi-tenant inbound must never
  // do. Fall through: the message is then handled as a lead reply, which is
  // org-scoped and fails closed on its own.
  const envOwner = normalizeWaNumber(env.OWNER_WHATSAPP_NUMBER);
  if (envOwner && senderNormalized === envOwner && tenantOrgId) {
    const chosen = await mostRecentlyAlertedOrg([tenantOrgId]);
    if (chosen) {
      logger.warn(
        { senderNormalized },
        "owner matched via env.OWNER_WHATSAPP_NUMBER (last resort) — resolved org by most-recent alert; set per-org owner numbers",
      );
      return chosen;
    }
  }
  return null;
}

// orgIds is REQUIRED. It was optional, and the one caller that omitted it turned
// this into a database-wide search — see the note at the env-owner fallback.
async function mostRecentlyAlertedOrg(orgIds: string[]): Promise<string | null> {
  if (orgIds.length === 0) return null;
  const ev = await db.event.findFirst({
    where:   { type: "ALERTED", orgId: { in: orgIds } },
    orderBy: { createdAt: "desc" },
    select:  { orgId: true },
  });
  return ev?.orgId ?? null;
}
