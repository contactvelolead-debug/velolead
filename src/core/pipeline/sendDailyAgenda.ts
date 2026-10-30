/**
 * The owner's booked day, once each morning.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 * The AI allocates leads into the owner's windows automatically. Without a daily
 * summary the owner would only ever see appointments one confirmation at a time
 * and could never see the SHAPE of their day — which is exactly what they need to
 * decide whether to open another window.
 *
 * It also closes the capacity feedback loop. When tomorrow is at maxPerDay, the
 * last line says so. That is the moment the owner's own limit starts costing them
 * leads, and it arrives inside a message they already read — not buried in a
 * settings page they would have to think to visit.
 *
 * Delivery, idempotency and the sweep all mirror sendWarmDigest.ts: WhatsApp
 * free-form first then email, one send per IST day tracked in
 * Organization.config.lastAgendaAt (NOT an Event row — Event.leadId is NOT NULL
 * and an agenda spans many leads).
 *
 * Sends NOTHING when the day is empty. A daily "you have no appointments" message
 * is how a product gets muted.
 */
import type { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";
import { emailChannel } from "@/messaging/email/resendChannel";
import { sendWAText } from "@/messaging/whatsapp/sendWaText";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import { resolveOwnerAlertPhone } from "@/core/org/ownerNotify";
import { ownerWhatsappEnvDefault } from "@/core/org/ownerEnvFallback";
import { resolveOwnerEmailRecipient } from "@/core/org/ownerAlertEmail";
import { resolveBookingConfig } from "@/core/org/bookingConfig";
import { getLeadUsage } from "@/core/billing/usage";
import { istDayIndex, formatIstTime } from "@/core/booking/generateSlots";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

type OrgConfig = Record<string, unknown>;

function readConfig(config: unknown): OrgConfig {
  return config && typeof config === "object" && !Array.isArray(config)
    ? { ...(config as OrgConfig) }
    : {};
}

/** True when both instants fall on the same IST calendar day (UTC+5:30, no DST). */
function sameIstDay(a: Date, b: Date): boolean {
  return istDayIndex(a) === istDayIndex(b);
}

/** UTC bounds of one IST day, given any instant inside it. */
export function istDayBounds(at: Date): { start: Date; end: Date } {
  const day   = istDayIndex(at);
  const start = new Date(day * 86_400_000 - 5.5 * 3_600_000);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

interface AgendaRow {
  leadId: string;
  at:     Date;
  name:   string | null;
  phone:  string | null;
  hot:    boolean;
}

export function buildAgendaWhatsApp(rows: AgendaRow[], tomorrowFull: boolean, appUrl: string): string {
  const lines = [`📅 *Aaj ${rows.length} appointment${rows.length === 1 ? "" : "s"}:*`, ""];
  for (const r of rows) {
    lines.push(`${formatIstTime(r.at)} — ${r.name ?? "Unknown"}${r.hot ? " 🔥" : ""}${r.phone ? ` · ${r.phone}` : ""}`);
  }
  if (tomorrowFull) {
    lines.push("", "⚠️ Kal ka din bhar gaya hai. Aur time chahiye toh Settings → Booking mein window badha dijiye.");
  }
  lines.push("", `${appUrl}/leads`);
  return lines.join("\n");
}

/** `leadsUrl` is the full URL of the leads list the RECIPIENT can open. */
export function buildAgendaEmail(rows: AgendaRow[], tomorrowFull: boolean, leadsUrl: string): string {
  const lines = [
    `You have ${rows.length} appointment${rows.length === 1 ? "" : "s"} booked today.`,
    "", "─────────────────────────────",
  ];
  for (const r of rows) {
    lines.push(`${formatIstTime(r.at)}   ${r.name ?? "Unknown"}${r.hot ? "  (hot)" : ""}`);
    if (r.phone) lines.push(`          ${r.phone}`);
  }
  lines.push("─────────────────────────────");
  if (tomorrowFull) {
    lines.push("", "Tomorrow is at your daily limit. Leads asking for a time after that",
      "are being pushed further out — add another window in Settings → Booking.");
  }
  lines.push("", `All leads: ${leadsUrl}`, "", "— Velolead");
  return lines.join("\n");
}

/**
 * Build and deliver one org's agenda. Returns true when something was sent.
 * Never throws — one org's failure must not abort the sweep.
 */
export async function sendDailyAgendaForOrg(orgId: string, now = new Date()): Promise<boolean> {
  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { id: true, config: true },
  });
  if (!org) return false;

  const cfg = resolveBookingConfig(org.config);
  if (!cfg.enabled) return false;

  const config = readConfig(org.config);

  // ── At most one agenda per IST day ────────────────────────────────────────
  const lastRaw   = config.lastAgendaAt;
  const lastAt    = typeof lastRaw === "string" ? new Date(lastRaw) : null;
  const lastValid = lastAt && !Number.isNaN(lastAt.getTime()) ? lastAt : null;
  if (lastValid && sameIstDay(lastValid, now)) return false;

  // Billing gate — an org with no active subscription spends zero.
  const usage = await getLeadUsage(orgId);
  if (usage.billingBlocked) return false;

  const today    = istDayBounds(now);
  const tomorrow = istDayBounds(new Date(now.getTime() + 86_400_000));

  const [appointments, tomorrowCount] = await Promise.all([
    db.appointment.findMany({
      where:   { orgId, status: "CONFIRMED", scheduledFor: { gte: today.start, lt: today.end } },
      orderBy: { scheduledFor: "asc" },
      select:  { scheduledFor: true, lead: { select: { id: true, name: true, phone: true, score: true } } },
      take:    100,
    }),
    db.appointment.count({
      where: { orgId, status: "CONFIRMED", scheduledFor: { gte: tomorrow.start, lt: tomorrow.end } },
    }),
  ]);

  if (appointments.length === 0) return false; // never send an empty agenda

  const rows: AgendaRow[] = appointments
    .filter((a) => a.scheduledFor)
    .map((a) => ({
      leadId: a.lead.id,
      at:     a.scheduledFor as Date,
      name:   a.lead.name,
      phone:  a.lead.phone,
      hot:    a.lead.score === "HOT",
    }));

  const appUrl       = env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  const tomorrowFull = tomorrowCount >= cfg.maxPerDay;

  // ── 1. WhatsApp free-form ─────────────────────────────────────────────────
  let sentVia: "whatsapp" | "email" | null = null;
  const waCreds    = await getOrgWhatsAppCreds(orgId);
  // Null when unset OR when it is the business number itself → email below.
  const ownerPhone = resolveOwnerAlertPhone(org.config, ownerWhatsappEnvDefault(), waCreds);
  if (ownerPhone) {
    if (await sendWAText(ownerPhone, buildAgendaWhatsApp(rows, tomorrowFull, appUrl), waCreds)) {
      sentVia = "whatsapp";
    }
  }

  // ── 2. Email fallback ─────────────────────────────────────────────────────
  // Admin, or — for a client business with no users — its agency's admin.
  if (!sentVia) {
    const recipient = await resolveOwnerEmailRecipient(orgId);
    if (recipient) {
      try {
        await emailChannel.send({
          to:      { email: recipient.email, name: recipient.name },
          subject: `${recipient.subjectPrefix}${rows.length} appointment${rows.length === 1 ? "" : "s"} today — Velolead`,
          body:    buildAgendaEmail(rows, tomorrowFull, `${appUrl}${recipient.leadsPath}`),
          leadId:  rows[0].leadId, // representative lead, for channel metadata
        });
        sentVia = "email";
      } catch (err) {
        logger.warn({ orgId, err: String(err) }, "dailyAgenda: email fallback failed");
      }
    }
  }

  if (!sentVia) {
    // Don't stamp lastAgendaAt — nothing was delivered, so tomorrow's run should
    // try again rather than skip this day forever.
    logger.warn({ orgId, count: rows.length }, "dailyAgenda: no WhatsApp or email destination — not sent");
    return false;
  }

  config.lastAgendaAt = now.toISOString();
  await db.organization.update({ where: { id: orgId }, data: { config: config as Prisma.InputJsonValue } });

  logger.info({ orgId, count: rows.length, tomorrowFull, via: sentVia }, "dailyAgenda: sent");
  return true;
}

/** Cron entry point: every org with at least one confirmed appointment today. */
export async function sendDailyAgendaToAllOrgs(now = new Date()): Promise<void> {
  const today = istDayBounds(now);

  // One grouped query — most orgs have no appointments at all.
  const groups = await db.appointment.groupBy({
    by:    ["orgId"],
    where: { status: "CONFIRMED", scheduledFor: { gte: today.start, lt: today.end } },
    _count: { _all: true },
  });

  let sent = 0;
  for (const g of groups) {
    try {
      if (await sendDailyAgendaForOrg(g.orgId, now)) sent++;
    } catch (err) {
      logger.error({ orgId: g.orgId, err: String(err) }, "dailyAgenda: org failed — continuing sweep");
    }
  }
  logger.info({ orgCount: groups.length, sent }, "dailyAgenda: sweep complete");
}
