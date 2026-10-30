"use server";
import { revalidatePath } from "next/cache";
import type { LeadStatus } from "@prisma/client";
import { requireOrg } from "@/auth/requireOrg";
import { requireManagedOrg, ManagedOrgAccessError } from "@/auth/requireManagedOrg";
import { AdminRequiredError } from "@/auth/requireAdmin";
import { leadRepo } from "@/db/repositories/leadRepo";
import { sendWAText } from "@/messaging/whatsapp/sendWaText";
import { hasWhatsApp } from "@/messaging/whatsapp/waCreds";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import { isOptedOut } from "@/core/leads/optOut";
import { markHumanTakeover, resumeAi } from "@/core/leads/humanTakeover";
import { afterResume } from "@/core/pipeline/handBack";
import { db } from "@/db/prisma";
import { reportError } from "@/lib/reportError";

// WhatsApp only permits free-form ("session") text within 24h of the lead's last
// inbound WhatsApp message. Outside it, only pre-approved templates are allowed.
const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function updateAssignee(
  leadId: string,
  userId: string | null,
): Promise<void> {
  const { orgId } = await requireOrg();
  // Verify the target user belongs to this org (or allow unassign with null)
  if (userId) {
    const user = await db.user.findFirst({ where: { id: userId, orgId }, select: { id: true } });
    if (!user) return;
  }
  // A foreign key, not a relation write: leadRepo.update runs updateMany (so the
  // org scope stays in the WHERE), and updateMany rejects connect/disconnect at
  // RUNTIME — every reassignment used to throw. assignedAt mirrors routeLead.
  await leadRepo.update(orgId, leadId, {
    assignedToId: userId,
    assignedAt:   userId ? new Date() : null,
  });
  revalidatePath(`/leads/${leadId}`);
}

/**
 * Which org a lead action runs against, and where its pages live.
 *
 * No targetOrgId → the caller's own org through requireOrg(), exactly as before.
 * That path deliberately does NOT go through requireManagedOrg: it demands ADMIN
 * even for your own org, and a SALESPERSON replying to their own assigned lead
 * would suddenly be refused.
 *
 * targetOrgId → an agency acting on a client (whose org has no users, so the
 * agency is the only one who can ever reply). requireManagedOrg is the single
 * cross-org chokepoint; its returned orgId is used, never the input.
 */
async function resolveLeadOrg(targetOrgId?: string): Promise<{ orgId: string; managed: boolean }> {
  if (!targetOrgId) {
    const { orgId } = await requireOrg();
    return { orgId, managed: false };
  }
  return requireManagedOrg(targetOrgId);
}

// Revalidating /leads/... after an agency reply refreshes the AGENCY's own lead
// page, not the client view they are looking at — the new message would not
// appear until a hard reload.
function leadPaths(orgId: string, leadId: string, managed: boolean) {
  const list = managed ? `/agency/client/${orgId}/leads` : "/leads";
  return { list, detail: `${list}/${leadId}` };
}

export async function updateLeadStatus(leadId: string, status: LeadStatus, targetOrgId?: string) {
  // Auth failures throw (to the route's error boundary) rather than no-op: a
  // status button that silently does nothing looks like it worked.
  const { orgId, managed } = await resolveLeadOrg(targetOrgId);
  // orgId-scoped — silently no-ops if lead belongs to another org
  await leadRepo.updateStatus(orgId, leadId, status);
  const paths = leadPaths(orgId, leadId, managed);
  revalidatePath(paths.detail);
  revalidatePath(paths.list);
}

export async function sendMessage(
  leadId: string,
  body: string,
  targetOrgId?: string,
): Promise<{ error?: string; notice?: string }> {
  let orgId: string;
  let managed: boolean;
  try {
    ({ orgId, managed } = await resolveLeadOrg(targetOrgId));
  } catch (err) {
    if (err instanceof AdminRequiredError)    return { error: "Only admins can reply for a client business." };
    if (err instanceof ManagedOrgAccessError) return { error: "You don't manage this business." };
    throw err; // includes Next's sign-in redirect
  }
  const paths = leadPaths(orgId, leadId, managed);

  const text = body.trim();
  if (!text) return { error: "Message cannot be empty" };

  // Org-scoped fetch — returns null if the lead isn't ours
  const lead = await leadRepo.findById(orgId, leadId);
  if (!lead) return { error: "Lead not found" };

  // ── Leads are messaged ONLY via WhatsApp ─────────────────────────────────
  // No phone → we can't WhatsApp them, and we never email a lead from Velolead's
  // shared address. Tell the owner to email this lead from their OWN business email.
  if (!lead.phone) {
    return {
      error: lead.email
        ? `This lead has no phone number, so we can't message them on WhatsApp. ` +
          `Please email them yourself from your own business email: ${lead.email}`
        : "This lead has no phone number, so we can't message them on WhatsApp.",
    };
  }

  // Opt-out gate: this lead asked to stop WhatsApp messages — don't send.
  if (await isOptedOut(orgId, lead.phone)) {
    return { error: "This lead opted out of WhatsApp messages (replied STOP). Reach them by phone instead." };
  }

  // This org's OWN WhatsApp creds (env fallback in dev only) — never another org's.
  const waCreds = await getOrgWhatsAppCreds(orgId);
  if (!hasWhatsApp(waCreds)) {
    return {
      error: managed
        ? "This client's WhatsApp isn't connected yet — connect their number in this client's Settings."
        : "WhatsApp isn't connected yet — connect your number in Settings → Channels.",
    };
  }

  // WhatsApp free-form text is only delivered inside the 24h customer-service
  // window, which opens on the lead's most recent INBOUND WhatsApp message.
  const lastWaInbound = await db.message.findFirst({
    where:   { orgId, conversation: { leadId }, direction: "INBOUND", channel: "whatsapp" },
    orderBy: { sentAt: "desc" },
    select:  { sentAt: true },
  });
  const windowOpen =
    !!lastWaInbound && Date.now() - lastWaInbound.sentAt.getTime() <= WHATSAPP_WINDOW_MS;
  if (!windowOpen) {
    return {
      error:
        "This lead hasn't messaged you on WhatsApp in the last 24 hours, so WhatsApp won't " +
        "deliver a free-form message. Wait for them to reply, or call them directly.",
    };
  }

  const waPhone = lead.phone.replace(/^\+/, "").replace(/[\s\-]/g, "");
  const waId    = await sendWAText(waPhone, text, waCreds); // the owner's exact typed text
  if (!waId) {
    return {
      error:
        "WhatsApp didn't accept the message. Try once more — if it keeps failing, " +
        "check your number under Settings → Channels.",
    };
  }

  // The message is ALREADY delivered. From here nothing may report failure to the
  // owner, because the only thing they can do with an error is press send again —
  // and the lead would receive it twice, in the owner's own words. Persisting is
  // best-effort; a missing history row is a smaller harm than a duplicate message
  // to a customer, and the failure is escalated rather than hidden.
  try {
  await db.$transaction(async (tx) => {
    const convo = await tx.conversation.upsert({
      where:  { leadId },
      update: {},
      create: { orgId, leadId },
    });
    await tx.message.create({
      data: {
        orgId,
        conversationId: convo.id,
        direction:      "OUTBOUND",
        channel:        "whatsapp",
        body:           text,
        metadata:       { channelMessageId: waId, source: "owner_reply" },
      },
    });
  });
  } catch (err) {
    reportError(err, {
      action: "sendMessage",
      leadId,
      channelMessageId: waId,
      alert: "message-delivered-but-unsaved",
      impact: "The lead received this message; it is missing from the conversation history.",
    });
    revalidatePath(paths.detail);
    // A notice, not an error: the UI treats a notice as "sent, with something to
    // know", which is exactly the truth here.
    return { notice: "Sent — but we couldn't save it to the conversation below. Please don't send it again." };
  }

  // A person is now handling this lead — the AI steps back until "Let AI
  // continue". Best-effort for the same reason as the save above: the message is
  // delivered, so nothing here may tell the owner it failed.
  try {
    await markHumanTakeover({ orgId, leadId, via: "dashboard" });
  } catch (err) {
    reportError(err, {
      action: "sendMessage",
      leadId,
      alert:  "human-takeover-not-recorded",
      impact: "The owner replied, but the AI was not paused and may also answer this lead.",
    });
  }

  revalidatePath(paths.detail);
  return {};
}

/** "Let AI continue" — hand a lead the owner took over back to the AI. */
export async function resumeAiOnLead(leadId: string, targetOrgId?: string): Promise<void> {
  // Same org resolution as every other lead action: own org, or a client the
  // caller's agency manages (the returned orgId, never the input).
  const { orgId, managed } = await resolveLeadOrg(targetOrgId);
  if (await resumeAi({ orgId, leadId, by: "dashboard" })) {
    // The customer may have written while the AI was paused — let it answer now —
    // and an unhandled HOT lead gets its "call now" reminders back. afterResume
    // never throws; this catch is only a backstop.
    await afterResume(orgId, leadId).catch((err) =>
      reportError(err, { action: "resumeAiOnLead", leadId, alert: "after-resume-failed" }),
    );
  }
  const paths = leadPaths(orgId, leadId, managed);
  revalidatePath(paths.detail);
  revalidatePath(paths.list);
}
