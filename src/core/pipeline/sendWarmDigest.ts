/**
 * Daily WARM-lead digest.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 * Owner alerts fire ONLY for HOT leads (that is the "call these 3 now" promise and
 * it should stay that way). But a lead that replied and was classified WARM then
 * produced NO notification at all — so an owner could go a whole day with engaged
 * leads sitting in the dashboard and zero signal from Velolead, and reasonably
 * conclude the product was dead. This digest closes that gap once a day without
 * touching the HOT interrupt path.
 *
 * ── Delivery ─────────────────────────────────────────────────────────────────
 * WhatsApp free-form first (matches the WhatsApp-first promise, and the 24h window
 * is usually open for an owner who has been acting on alerts), falling back to
 * email — the same priority order alertSalesperson already uses. A digest is a
 * "review when you have a minute" artefact, so email is a perfectly good landing
 * place when the WhatsApp window has closed.
 *
 * ── Spend + idempotency ──────────────────────────────────────────────────────
 * Billing-blocked orgs are skipped entirely (zero spend, mirroring handleNewLead
 * and qualifyLead). Idempotency uses Organization.config.lastWarmDigestAt rather
 * than an Event row, because Event.leadId is NOT NULL — a digest spans many leads
 * and belongs to no single one — and EventType is a Prisma enum we cannot extend
 * without a migration against the baselined production database.
 */
import { db } from "@/db/prisma";
import { emailChannel } from "@/messaging/email/resendChannel";
import { sendWAText } from "@/messaging/whatsapp/sendWaText";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import { resolveOwnerAlertPhone } from "@/core/org/ownerNotify";
import { ownerWhatsappEnvDefault } from "@/core/org/ownerEnvFallback";
import { resolveOwnerEmailRecipient } from "@/core/org/ownerAlertEmail";
import { getWaitingSince } from "@/core/leads/humanTakeover";
import { getLeadUsage } from "@/core/billing/usage";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { Prisma } from "@prisma/client";

/** Default look-back for an org that has never received a digest. */
const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Hard cap so a long-dormant org's first digest can't list months of leads. */
const MAX_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** How many leads to name individually before switching to "+N more". */
const MAX_LISTED = 5;
/** Statuses meaning the owner has already dealt with the lead — never re-surface. */
const HANDLED_STATUSES = ["QUALIFIED", "CONVERTED", "DISQUALIFIED"] as const;

type OrgConfig = Record<string, unknown>;

function readConfig(config: unknown): OrgConfig {
  return config && typeof config === "object" && !Array.isArray(config)
    ? { ...(config as OrgConfig) }
    : {};
}

/** True when both instants fall on the same calendar day in IST (UTC+5:30, no DST). */
function sameIstDay(a: Date, b: Date): boolean {
  const IST = 5.5 * 3_600_000;
  return Math.floor((a.getTime() + IST) / 86_400_000) === Math.floor((b.getTime() + IST) / 86_400_000);
}

interface DigestLead {
  id:    string;
  name:  string | null;
  phone: string | null;
}

/**
 * `waitingOnYou` = leads the owner took over whose customer is waiting for a reply
 * (the AI is paused on them, so nobody else will answer). Listed FIRST — it is the
 * one line in this message that is someone else's unanswered question.
 * Exported for tests.
 */
export function buildWhatsAppBody(leads: DigestLead[], total: number, appUrl: string, waitingOnYou = 0): string {
  const lines: string[] = [];
  if (waitingOnYou > 0) {
    lines.push(
      `🙋 *${waitingOnYou} lead${waitingOnYou === 1 ? "" : "s"}* aapke reply ka wait kar rahe hain — aap khud handle kar rahe the, isliye AI ne jawab nahi diya.`,
      `Dekhiye: ${appUrl}/leads?view=yours`,
      "",
    );
  }
  if (total > 0) {
    lines.push(`🌤 *${total} warm lead${total === 1 ? "" : "s"}* aaj — inhone reply kiya hai but abhi tak close nahi hue.`, "");
    for (const l of leads) {
      lines.push(`• ${l.name ?? "Unknown"}${l.phone ? ` — ${l.phone}` : ""}`);
    }
    if (total > leads.length) lines.push(`• +${total - leads.length} aur`);
    lines.push("", `Poori list: ${appUrl}/leads`);
  }
  return lines.join("\n").trim();
}

/** `leadsUrl` is the full URL of the leads list the RECIPIENT can open. Exported for tests. */
export function buildEmailBody(leads: DigestLead[], total: number, leadsUrl: string, waitingOnYou = 0): string {
  const lines: string[] = [];
  if (waitingOnYou > 0) {
    lines.push(
      `${waitingOnYou} lead${waitingOnYou === 1 ? " is" : "s are"} waiting for your reply.`,
      "You were handling them yourself, so the AI did not answer.",
      `See them: ${leadsUrl}?view=yours`,
      "",
    );
  }
  if (total > 0) {
    lines.push(
      `You have ${total} warm lead${total === 1 ? "" : "s"} from the last day.`,
      "",
      "These leads replied to your first message but are not hot yet — a quick call",
      "or a personal message usually moves them.",
      "",
      "─────────────────────────────",
    );
    for (const l of leads) {
      lines.push(`${l.name ?? "Unknown"}${l.phone ? `   ${l.phone}` : ""}`);
      lines.push(`   ${leadsUrl}/${l.id}`);
    }
    if (total > leads.length) lines.push(`…and ${total - leads.length} more.`);
    lines.push("─────────────────────────────");
  }
  lines.push("", `All leads: ${leadsUrl}`, "", "— Velolead");
  return lines.join("\n");
}

/** Leads the owner took over whose customer is waiting on them. Org-scoped. */
async function leadsWaitingOnOwner(orgId: string): Promise<string[]> {
  const paused = await db.lead.findMany({
    where:  { orgId, aiPausedAt: { not: null } },
    select: { id: true },
    take:   200,
  });
  const waiting = await getWaitingSince(orgId, paused.map((p) => p.id));
  return Array.from(waiting.entries()).filter(([, since]) => since !== null).map(([id]) => id);
}

/**
 * Build and deliver one org's digest. Returns true when a digest was actually sent.
 * Never throws — a single org's failure must not abort the whole cron sweep.
 */
export async function sendWarmDigestForOrg(orgId: string, now = new Date()): Promise<boolean> {
  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { id: true, config: true },
  });
  if (!org) return false;

  const config = readConfig(org.config);

  // ── Idempotency: at most one digest per IST day ───────────────────────────
  const lastRaw = config.lastWarmDigestAt;
  const lastAt  = typeof lastRaw === "string" ? new Date(lastRaw) : null;
  const lastValid = lastAt && !Number.isNaN(lastAt.getTime()) ? lastAt : null;
  if (lastValid && sameIstDay(lastValid, now)) {
    logger.info({ orgId }, "warmDigest: already sent today — skipping");
    return false;
  }

  // ── Billing gate: an org with no active subscription spends ZERO ──────────
  const usage = await getLeadUsage(orgId);
  if (usage.billingBlocked) {
    logger.info({ orgId, status: usage.status }, "warmDigest: outreach paused (no active subscription) — skipping");
    return false;
  }

  // ── Collect the window's still-open WARM leads ────────────────────────────
  const windowStart = new Date(
    Math.max(
      (lastValid?.getTime() ?? now.getTime() - DEFAULT_WINDOW_MS),
      now.getTime() - MAX_WINDOW_MS,
    ),
  );

  const warmWhere = {
    orgId,
    score:     "WARM" as const,
    status:    { notIn: [...HANDLED_STATUSES] },
    createdAt: { gte: windowStart },
  };

  // The count is a SEPARATE query from the page of leads we name. Deriving the
  // total from a take:50 page capped the headline at "50 warm leads" no matter
  // how many there really were — the exact number the owner is being asked to
  // act on, quietly wrong for any org having a good week.
  const [warmLeads, total] = await Promise.all([
    db.lead.findMany({
      where:   warmWhere,
      orderBy: { createdAt: "desc" },
      select:  { id: true, name: true, phone: true },
      take:    MAX_LISTED, // only the ones we actually name
    }),
    db.lead.count({ where: warmWhere }),
  ]);

  // Leads the owner took over and has left unanswered (the AI is paused on them).
  const waitingIds   = await leadsWaitingOnOwner(orgId);
  const waitingOnYou = waitingIds.length;

  if (total === 0 && waitingOnYou === 0) {
    logger.info({ orgId }, "warmDigest: no open warm leads and nothing waiting on the owner — nothing to send");
    return false;
  }

  const appUrl = env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  const listed = warmLeads;
  // Channel metadata needs one representative lead; with no warm leads it is a waiting one.
  const representativeLeadId = listed[0]?.id ?? waitingIds[0];

  // ── 1. WhatsApp free-form (works while the owner's 24h window is open) ────
  let sentVia: "whatsapp" | "email" | null = null;
  const waCreds    = await getOrgWhatsAppCreds(orgId);
  // Null when unset OR when it is the business number itself → email below.
  const ownerPhone = resolveOwnerAlertPhone(org.config, ownerWhatsappEnvDefault(), waCreds);
  if (ownerPhone) {
    const waId = await sendWAText(ownerPhone, buildWhatsAppBody(listed, total, appUrl, waitingOnYou), waCreds);
    if (waId) sentVia = "whatsapp";
  }

  // ── 2. Email fallback (admin → a client's agency admin → global default) ──
  if (!sentVia) {
    const recipient = await resolveOwnerEmailRecipient(orgId);
    if (recipient) {
      try {
        await emailChannel.send({
          to:      { email: recipient.email, name: recipient.name },
          subject: `${recipient.subjectPrefix}${
            waitingOnYou > 0
              ? `${waitingOnYou} lead${waitingOnYou === 1 ? "" : "s"} waiting for your reply`
              : `${total} warm lead${total === 1 ? "" : "s"} waiting`
          } — Velolead`,
          body:    buildEmailBody(listed, total, `${appUrl}${recipient.leadsPath}`, waitingOnYou),
          leadId:  representativeLeadId, // representative lead for channel metadata
        });
        sentVia = "email";
      } catch (err) {
        logger.warn({ orgId, err: String(err) }, "warmDigest: email fallback failed");
      }
    }
  }

  if (!sentVia) {
    // Do NOT stamp lastWarmDigestAt — nothing was delivered, so tomorrow's run
    // should try again over the same window rather than skip these leads forever.
    logger.warn({ orgId, total }, "warmDigest: no WhatsApp or email destination — not sent");
    return false;
  }

  config.lastWarmDigestAt = now.toISOString();
  await db.organization.update({
    where: { id: orgId },
    data:  { config: config as Prisma.InputJsonValue },
  });

  logger.info({ orgId, total, via: sentVia }, "warmDigest: sent");
  return true;
}

/**
 * Cron entry point: digest every org that has at least one open WARM lead in the
 * look-back window. Orgs are processed sequentially and independently so one bad
 * org (missing creds, provider error) can never abort the sweep.
 */
export async function sendWarmDigestToAllOrgs(now = new Date()): Promise<void> {
  const since = new Date(now.getTime() - MAX_WINDOW_MS);

  // One grouped query instead of scanning every org — most orgs have no warm leads.
  const groups = await db.lead.groupBy({
    by:    ["orgId"],
    where: {
      score:     "WARM",
      status:    { notIn: [...HANDLED_STATUSES] },
      createdAt: { gte: since },
    },
    _count: { _all: true },
  });

  // Plus every org with a lead the owner took over — they may have customers
  // waiting on them even on a day with no warm leads at all.
  const takenOver = await db.lead.groupBy({
    by:    ["orgId"],
    where: { aiPausedAt: { not: null } },
  });
  const orgIds = Array.from(new Set([...groups.map((g) => g.orgId), ...takenOver.map((t) => t.orgId)]));

  logger.info({ orgCount: orgIds.length }, "warmDigest: sweep started");

  let sent = 0;
  for (const orgId of orgIds) {
    try {
      if (await sendWarmDigestForOrg(orgId, now)) sent++;
    } catch (err) {
      logger.error({ orgId, err: String(err) }, "warmDigest: org failed — continuing sweep");
    }
  }

  logger.info({ orgCount: orgIds.length, sent }, "warmDigest: sweep complete");
}
