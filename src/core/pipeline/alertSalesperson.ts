/**
 * Alerts the org's ADMIN user when a new lead has been auto-responded to.
 *
 * Channel priority for the owner alert (CLAUDE.md differentiator #4):
 *   1. WhatsApp (if OWNER_WHATSAPP_NUMBER + WHATSAPP_PHONE_NUMBER_ID are set)
 *   2. Email (Resend) — fallback
 *
 * Idempotency: checks for an existing ALERTED event before sending.
 * Safe to call on every pg-boss retry — will no-op if already sent.
 */
import { db } from "@/db/prisma";
import { emailChannel } from "@/messaging/email/resendChannel";
import { resolveOwnerAlertPhone } from "@/core/org/ownerNotify";
import { ownerWhatsappEnvDefault } from "@/core/org/ownerEnvFallback";
import { resolveOwnerEmailRecipient } from "@/core/org/ownerAlertEmail";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import {
  resolveWaTransport,
  hasWhatsApp,
  pickTemplate,
  type WhatsAppSendCreds,
} from "@/messaging/whatsapp/waCreds";
import { getProvider, MetaWhatsAppError } from "@/messaging/whatsapp/providers";
import { boss, bossReady } from "@/queue/boss";
import { JOB_NAMES } from "@/queue/jobs";
import { resolveNudgeConfig } from "@/core/org/nudgeConfig";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

interface AlertPayload { leadId: string }

export async function alertSalesperson({ leadId }: AlertPayload): Promise<void> {
  // ── 1. Idempotency guard ──────────────────────────────────────────────────
  const alreadyAlerted = await db.event.findFirst({
    where:  { leadId, type: "ALERTED" },
    select: { id: true },
  });
  if (alreadyAlerted) {
    logger.info({ leadId }, "alertSalesperson: already alerted — skip");
    return;
  }

  // ── 2. Fetch lead + org (include assignedTo for rep-aware alerting) ──────
  const lead = await db.lead.findUnique({
    where:   { id: leadId },
    include: { org: true, assignedTo: { select: { email: true, name: true } } },
  });
  if (!lead) {
    logger.error({ leadId }, "alertSalesperson: lead not found — dropping");
    return;
  }

  // ── 3. Gather context from events ─────────────────────────────────────────
  const [reachEvent, classEvent, responseEvent] = await Promise.all([
    db.event.findFirst({ where: { leadId, type: "REACHABILITY_CHECKED" }, select: { meta: true } }),
    db.event.findFirst({ where: { leadId, type: "CLASSIFIED" },           select: { meta: true } }),
    db.event.findFirst({ where: { leadId, type: "RESPONSE_SENT" },        select: { meta: true } }),
  ]);
  const reachMeta  = reachEvent?.meta  as { status?: string; reason?: string } | null;
  const classMeta  = classEvent?.meta  as { class?: string; reason?: string }  | null;
  const responseMs = (responseEvent?.meta as { responseTimeMs?: number } | null)?.responseTimeMs;

  const enquiry = extractEnquiry(lead.rawPayload);

  // ── 4. Try WhatsApp owner alert first ─────────────────────────────────────
  // Destination resolves from THIS lead's org first; env.OWNER_WHATSAPP_NUMBER is
  // only a last-resort default, never the primary routing target (multi-tenant).
  // The alert goes from THIS org's own WhatsApp number (env fallback in dev only),
  // never another org's identity.
  const waCreds = await getOrgWhatsAppCreds(lead.orgId);
  // Null when the owner's number IS the business number — WhatsApp cannot deliver
  // a message to itself, so the alert goes straight to the email fallback below.
  const ownerPhone = resolveOwnerAlertPhone(lead.org.config, ownerWhatsappEnvDefault(), waCreds);
  let alertedVia: "whatsapp" | "email" | null = null;
  // Stored in the ALERTED event so inbound WA replies can be matched back to this lead
  let ownerWaMessageId: string | undefined;

  if (ownerPhone && hasWhatsApp(waCreds)) {
    try {
      ownerWaMessageId = await sendWhatsAppOwnerAlert({ lead, enquiry, ownerPhone, waCreds });
      logger.info({ leadId, to: ownerPhone, ownerWaMessageId }, "Owner alerted via WhatsApp");
      alertedVia = "whatsapp";
    } catch (err) {
      logger.warn({ leadId, err: String(err) }, "WhatsApp owner alert failed — falling back to email");
    }
  }

  // ── 5. Email fallback ─────────────────────────────────────────────────────
  // Priority: assigned rep → org admin → (client business) its agency's admin →
  // env fallback. See ownerAlertEmail.ts — a client org has no users of its own.
  let escalatedToAgency = false;
  if (!alertedVia) {
    const recipient = await resolveOwnerEmailRecipient(lead.orgId, lead.assignedTo);
    if (!recipient) {
      // A HOT lead the owner will never hear about. Returning with only a log line
      // left no trace on the lead itself, so the dashboard showed a hot lead that
      // looked handled. Record it: every step in this pipeline is supposed to be
      // visible on the lead, and this is the step that decides whether the owner
      // ever finds out.
      logger.error({ leadId }, "alertSalesperson: no WhatsApp or email configured — cannot alert");
      await db.event.create({
        data: {
          orgId:  lead.orgId,
          leadId,
          type:   "FAILED",
          meta:   { step: "owner_alert", reason: "no_owner_channel_configured" },
        },
      });
      return;
    }
    const subject = `${recipient.subjectPrefix}Call now: ${lead.name ?? "New lead"}${lead.score === "HOT" ? " 🔥" : ""}`;
    const leadUrl = `${env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "")}${recipient.leadsPath}/${lead.id}`;
    const body    = buildEmailBody({ lead, enquiry, reachMeta, classMeta, responseMs, leadUrl });
    await emailChannel.send({ to: { email: recipient.email, name: recipient.name }, subject, body, leadId });
    logger.info({ leadId, to: recipient.email, viaAgency: recipient.viaAgency }, "Rep/owner alerted via email");
    alertedVia        = "email";
    escalatedToAgency = recipient.viaAgency;
  }

  // ── 6. Record the alert (ownerWaMessageId enables reply→lead matching) ────
  await db.event.create({
    data: {
      orgId:  lead.orgId,
      leadId,
      type:   "ALERTED",
      meta: {
        via:              alertedVia,
        // Visible on the lead: this client's alert went to its agency, not the client.
        ...(escalatedToAgency ? { escalatedToAgency: true } : {}),
        ownerPhone:       ownerPhone || null,
        ownerWaMessageId: ownerWaMessageId ?? null, // matched when owner replies
      },
    },
  });

  // ── 7. Aggressive owner nudge ─────────────────────────────────────────────
  // When the owner was pinged on WhatsApp, keep re-pinging on the org's configured
  // interval until they HANDLE the lead (mark it won/lost/called) or the attempt
  // budget runs out — so a HOT lead is never missed. nudgeOwner re-reads the config
  // (and enforces quiet hours) on every tick; this only sets the FIRST delay.
  if (alertedVia === "whatsapp") {
    const nudgeCfg = resolveNudgeConfig(lead.org.config);
    if (nudgeCfg.enabled) {
      await bossReady;
      await boss.send(
        JOB_NAMES.NUDGE_OWNER,
        { leadId, attempt: 1 },
        { startAfter: new Date(Date.now() + nudgeCfg.intervalMinutes * 60_000) },
      );
    }
  }
}

// ── WhatsApp owner alert ──────────────────────────────────────────────────────

export async function sendWhatsAppOwnerAlert({
  lead,
  enquiry,
  ownerPhone,
  waCreds,
}: {
  lead:       { id: string; name?: string | null; phone?: string | null };
  enquiry:    string | null;
  ownerPhone: string;
  waCreds:    WhatsAppSendCreds | null;
}): Promise<string | undefined> {
  // Per-org transport (number/token/language) wins; env is dev/test fallback.
  const transport = resolveWaTransport(waCreds);
  if (!transport) throw new Error("sendWhatsAppOwnerAlert: no WhatsApp creds configured");

  const templateName = pickTemplate(waCreds, "ownerAlert") || env.WHATSAPP_OWNER_TEMPLATE_NAME || "velolead_owner_alert";
  const language     = transport.templateLanguage;
  const viewUrl      = `${env.NEXT_PUBLIC_APP_URL}/leads/${lead.id}`;

  // Template: "🔥 New lead: {{1}}\nPhone: {{2}}\n{{3}}\nView: {{4}}"
  // Truncate enquiry to 60 chars so it fits in a WhatsApp notification
  const enquirySnippet = enquiry ? enquiry.slice(0, 60) + (enquiry.length > 60 ? "…" : "") : "—";

  // Send via the org's resolved provider (Meta Cloud API today). Body params fill
  // {{1}}=name, {{2}}=phone, {{3}}=enquiry snippet, {{4}}=view URL in the template.
  try {
    const { messageId } = await getProvider(waCreds).sendTemplate({
      to:           ownerPhone,
      templateName,
      language,
      bodyParams: [
        lead.name  ?? "Unknown",
        lead.phone ?? "—",
        enquirySnippet,
        viewUrl,
      ],
    });
    return messageId;
  } catch (err) {
    if (err instanceof MetaWhatsAppError) throw new Error(`WA owner alert: ${err.apiError?.message ?? err.status}`);
    throw err;
  }
}

// ── Email body helpers ────────────────────────────────────────────────────────

export function extractEnquiry(raw: unknown): string | null {
  if (typeof raw !== "object" || !raw) return null;
  const msg = (raw as Record<string, unknown>).message;
  return typeof msg === "string" && msg.trim() ? msg.trim() : null;
}

function buildEmailBody({
  lead, enquiry, reachMeta, classMeta, responseMs, leadUrl,
}: {
  lead:       { name?: string | null; phone?: string | null; email?: string | null; id: string; createdAt: Date };
  enquiry:    string | null;
  reachMeta:  { status?: string; reason?: string } | null;
  classMeta:  { class?: string; reason?: string }  | null;
  responseMs: number | undefined;
  /** A page the RECIPIENT can open — an agency sees a client's lead under /agency. */
  leadUrl:    string;
}): string {
  const lines: string[] = ["A new lead needs your attention.", "", "─────────────────────────────"];
  lines.push(`Name:  ${lead.name ?? "Unknown"}`);
  if (lead.phone) lines.push(`Phone: ${lead.phone}   ← call now`);
  if (lead.email) lines.push(`Email: ${lead.email}`);
  lines.push("─────────────────────────────");
  if (enquiry) { lines.push(`Enquiry:\n"${enquiry}"\n`); }
  const cls = classMeta?.class;
  lines.push(`Classification: ${cls ? cls.toUpperCase() + (classMeta?.reason ? ` — ${classMeta.reason}` : "") : "New (awaiting reply)"}`);
  const reach = reachMeta?.status;
  lines.push(`Reachability:   ${reach === "VALID" ? "✓ Valid" : reach === "SUSPECT" ? `⚠ Suspect — ${reachMeta?.reason}` : "? Unknown"}`);
  if (responseMs !== undefined) lines.push(`Response time:  ${(responseMs / 1000).toFixed(1)} s`);
  lines.push("─────────────────────────────", "", `View: ${leadUrl}`, "", "— Velolead");
  if (reach === "SUSPECT") lines.push("", "⚠ Verify contact details before calling.");
  return lines.join("\n");
}
