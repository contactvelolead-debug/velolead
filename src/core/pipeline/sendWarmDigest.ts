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

function buildWhatsAppBody(leads: DigestLead[], total: number, appUrl: string): string {
  const lines = [
    `🌤 *${total} warm lead${total === 1 ? "" : "s"}* aaj — inhone reply kiya hai but abhi tak close nahi hue.`,
    "",
  ];
  for (const l of leads) {
    lines.push(`• ${l.name ?? "Unknown"}${l.phone ? ` — ${l.phone}` : ""}`);
  }
  if (total > leads.length) lines.push(`• +${total - leads.length} aur`);
  lines.push("", `Poori list: ${appUrl}/leads`);
  return lines.join("\n");
}

/** `leadsUrl` is the full URL of the leads list the RECIPIENT can open. */
function buildEmailBody(leads: DigestLead[], total: number, leadsUrl: string): string {
  const lines = [
    `You have ${total} warm lead${total === 1 ? "" : "s"} from the last day.`,
    "",
    "These leads replied to your first message but are not hot yet — a quick call",
    "or a personal message usually moves them.",
    "",
    "─────────────────────────────",
  ];
  for (const l of leads) {
    lines.push(`${l.name ?? "Unknown"}${l.phone ? `   ${l.phone}` : ""}`);
    lines.push(`   ${leadsUrl}/${l.id}`);
  }
  if (total > leads.length) lines.push(`…and ${total - leads.length} more.`);
  lines.push("─────────────────────────────", "", `All leads: ${leadsUrl}`, "", "— Velolead");
  return lines.join("\n");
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

  if (total === 0) {
    logger.info({ orgId }, "warmDigest: no open warm leads in window — nothing to send");
    return false;
  }

  const appUrl = env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  const listed = warmLeads;

  // ── 1. WhatsApp free-form (works while the owner's 24h window is open) ────
  let sentVia: "whatsapp" | "email" | null = null;
  const waCreds    = await getOrgWhatsAppCreds(orgId);
  // Null when unset OR when it is the business number itself → email below.
  const ownerPhone = resolveOwnerAlertPhone(org.config, ownerWhatsappEnvDefault(), waCreds);
  if (ownerPhone) {
    const waId = await sendWAText(ownerPhone, buildWhatsAppBody(listed, total, appUrl), waCreds);
    if (waId) sentVia = "whatsapp";
  }

  // ── 2. Email fallback (admin → a client's agency admin → global default) ──
  if (!sentVia) {
    const recipient = await resolveOwnerEmailRecipient(orgId);
    if (recipient) {
      try {
        await emailChannel.send({
          to:      { email: recipient.email, name: recipient.name },
          subject: `${recipient.subjectPrefix}${total} warm lead${total === 1 ? "" : "s"} waiting — Velolead`,
          body:    buildEmailBody(listed, total, `${appUrl}${recipient.leadsPath}`),
          leadId:  listed[0].id, // representative lead for channel metadata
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

  logger.info({ orgCount: groups.length }, "warmDigest: sweep started");

  let sent = 0;
  for (const g of groups) {
    try {
      if (await sendWarmDigestForOrg(g.orgId, now)) sent++;
    } catch (err) {
      logger.error({ orgId: g.orgId, err: String(err) }, "warmDigest: org failed — continuing sweep");
    }
  }

  logger.info({ orgCount: groups.length, sent }, "warmDigest: sweep complete");
}
