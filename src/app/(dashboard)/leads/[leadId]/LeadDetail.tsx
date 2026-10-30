import Link from "next/link";
import { notFound } from "next/navigation";
import { leadRepo } from "@/db/repositories/leadRepo";
import { db } from "@/db/prisma";
import { updateLeadStatus, resumeAiOnLead } from "./actions";
import { ComposeBox } from "./ComposeBox";
import { ReassignSelect } from "./ReassignSelect";
import { ChatBubble, Badge, Card, ContactIssueNotice } from "@/components/ui";
import { isFacebookViaEmail, isWhatsAppInbound, whatsAppAdHeadline } from "@/core/leads/leadSource";
import { getContactIssue } from "@/core/leads/contactIssue";
import { formatSlotLabelEn } from "@/core/booking/generateSlots";
import { resolveNudgeConfig } from "@/core/org/nudgeConfig";
import { cn } from "@/lib/cn";
import type { LeadStatus } from "@prisma/client";
import type { BadgeVariant as UIBadgeVariant } from "@/components/ui";

// ── status config ─────────────────────────────────────────────────────────────

const STATUS_OPTIONS: { value: LeadStatus; label: string }[] = [
  { value: "NEW",          label: "New"        },
  { value: "CONTACTED",    label: "Contacted"  },
  { value: "QUALIFYING",   label: "Qualifying" },
  { value: "QUALIFIED",    label: "Qualified ✓"},
  { value: "CONVERTED",    label: "Won 🎉"      },
  { value: "DISQUALIFIED", label: "Lost"       },
];

const STATUS_ACTIVE: Record<LeadStatus, string> = {
  NEW:          "ring-2 ring-blue-400  bg-blue-50   text-blue-700",
  CONTACTED:    "ring-2 ring-gray-400  bg-gray-100  text-gray-700",
  QUALIFYING:   "ring-2 ring-amber-400 bg-amber-50  text-amber-700",
  QUALIFIED:    "ring-2 ring-green-400 bg-green-50  text-green-700",
  CONVERTED:    "ring-2 ring-brand     bg-brand/5   text-brand",
  DISQUALIFIED: "ring-2 ring-red-400   bg-red-50    text-red-700",
};

// ── badge maps ────────────────────────────────────────────────────────────────

const SCORE_VARIANT: Record<string, UIBadgeVariant> = {
  HOT: "hot", WARM: "warm", COLD: "cold",
};
const SCORE_LABEL: Record<string, string> = {
  HOT: "🔥 HOT", WARM: "🌤 WARM", COLD: "❄ COLD",
};
const REACH_VARIANT: Record<string, UIBadgeVariant> = {
  VALID: "valid", SUSPECT: "suspect", UNKNOWN: "unknown",
};
const REACH_LABEL: Record<string, string> = {
  VALID: "✓ Reachable", SUSPECT: "⚠ Suspect", UNKNOWN: "? Unknown",
};

// ── helpers ───────────────────────────────────────────────────────────────────

function fmtSeconds(ms: number) {
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  // Round to whole seconds FIRST — rounding the remainder renders 119.6s as
  // "1m 60s", because Math.round(59.6) is 60.
  const whole = Math.round(s);
  return `${Math.floor(whole / 60)}m ${whole % 60}s`;
}

function fmtTime(d: Date) {
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

function fmtDateTime(d: Date) {
  return d.toLocaleString("en-IN", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

function fmtRelative(d: Date): string {
  const ms  = d.getTime() - Date.now();
  const abs = Math.abs(Math.floor(ms / 1000));
  const dir = ms < 0 ? "ago" : "from now";
  if (abs < 3600)  return `${Math.floor(abs / 60)} min ${dir}`;
  if (abs < 86400) return `${Math.floor(abs / 3600)} hr ${dir}`;
  return `${Math.floor(abs / 86400)}d ${dir}`;
}

/** Who sent an outbound message, from Message.metadata.source. */
const SENDER_LABEL: Record<string, string> = {
  ai_reply:                 "AI",
  appointment_offer:        "AI",
  appointment_confirmation: "AI",
  owner_app:                "You · WhatsApp app",
  owner_reply:              "You · dashboard",
  owner_relay:              "You · via WhatsApp",
};

function senderLabel(metadata: unknown): string | undefined {
  const source = metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>).source
    : undefined;
  return typeof source === "string" ? SENDER_LABEL[source] : undefined;
}

/** How the owner took over, in their words. */
const TAKEOVER_VIA: Record<string, string> = {
  whatsapp_app: "you replied from your WhatsApp app",
  dashboard:    "you replied from here",
  owner_relay:  "you replied through WhatsApp",
};

function waLink(phone: string): string {
  const digits = phone.replace(/[^\d]/g, "");
  const cc = digits.startsWith("91") && digits.length >= 12 ? digits : `91${digits}`;
  return `https://wa.me/${cc}`;
}

// ── view ──────────────────────────────────────────────────────────────────────

/**
 * One lead: details, status, the full conversation and a reply box.
 *
 * Shared by the owner's own /leads/[leadId] and an agency's view of a client's
 * lead. The agency route used to have no detail page at all — and a client org
 * is created with no users, so nobody could read what the AI said to that
 * client's leads. One component, so the two screens cannot drift apart.
 *
 * AUTHORIZATION IS THE CALLER'S JOB: pass an orgId that came from requireOrg()
 * or requireAgencyAccess(), never from the URL. Every read below is scoped by it.
 */
export async function LeadDetail({
  orgId,
  leadId,
  targetOrgId,
  backHref,
}: {
  orgId:        string;
  leadId:       string;
  /** Set only on the agency view: the client org the actions must act on. */
  targetOrgId?: string;
  backHref:     string;
}) {
  // A client org has no users (see api/agency/clients), so there is nobody to
  // reassign to. Not queried, not rendered — an empty picker reads as broken.
  const canReassign = !targetOrgId;

  const [lead, classEvent, followUpSteps, orgUsers, issue, appointment] = await Promise.all([
    leadRepo.findByIdWithConversation(orgId, leadId),
    db.event.findFirst({
      where:  { orgId, leadId, type: "CLASSIFIED" },
      select: { meta: true },
    }),
    db.followUpStep.findMany({
      where:   { orgId, leadId },
      orderBy: { step: "asc" },
      select:  { step: true, scheduledFor: true, sentAt: true, cancelledAt: true },
    }),
    canReassign
      ? db.user.findMany({
          where:   { orgId },
          select:  { id: true, name: true, email: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
    // Why no auto-response went out, if that's the case (org-scoped).
    getContactIssue(orgId, leadId),
    // The live appointment, if the AI has locked a time with this lead.
    db.appointment.findFirst({
      where:   { orgId, leadId, status: { in: ["CONFIRMED", "PROPOSED"] } },
      orderBy: { createdAt: "desc" },
      select:  { id: true, status: true, scheduledFor: true, durationMins: true, proposedSlots: true, createdAt: true },
    }),
  ]);

  if (!lead) notFound();

  const messages   = lead.conversation?.messages ?? [];
  const responseMs = lead.firstResponseAt
    ? lead.firstResponseAt.getTime() - lead.createdAt.getTime()
    : null;

  const scoreVar   = lead.score ? SCORE_VARIANT[lead.score] : null;
  const reachVar   = REACH_VARIANT[lead.reachabilityStatus] ?? "unknown";
  const fbViaEmail = isFacebookViaEmail(lead.rawPayload);
  const waInbound  = isWhatsAppInbound(lead.rawPayload);
  const adHeadline = whatsAppAdHeadline(lead.rawPayload);

  const classMeta = classEvent?.meta as { reason?: string } | null;
  const aiReason  = classMeta?.reason ?? null;

  // Only needed for the takeover banner; one org-scoped read of its config.
  const handBackMinutes = lead.aiPausedAt
    ? resolveNudgeConfig(
        (await db.organization.findUnique({ where: { id: orgId }, select: { config: true } }))?.config,
      ).handBackMinutes
    : 0;

  return (
    <div className="space-y-4">

      {/* ── Back ─────────────────────────────────────────────────────────── */}
      <Link
        href={backHref}
        className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-ink transition-colors"
      >
        ← All leads
      </Link>

      {/* ── Lead info card (pinned top) ───────────────────────────────────── */}
      <Card className="space-y-3">
        {/* Name + badges */}
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-bold text-[1.0625rem] text-ink leading-snug">
            {lead.name ?? "Unknown"}
          </h1>
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            {scoreVar
              ? <Badge variant={scoreVar}>{SCORE_LABEL[lead.score!]}</Badge>
              : <Badge variant="new">New</Badge>}
            <Badge variant={reachVar}>
              {REACH_LABEL[lead.reachabilityStatus] ?? "? Unknown"}
            </Badge>
            {fbViaEmail && (
              <Badge variant="neutral" icon="📱">Facebook (via email)</Badge>
            )}
            {waInbound && (
              <Badge variant="neutral" icon="💬">Messaged you first</Badge>
            )}
            {appointment?.status === "CONFIRMED" && appointment.scheduledFor && (
              <Badge variant="valid" icon="📅">
                {formatSlotLabelEn(appointment.scheduledFor, new Date())}
              </Badge>
            )}
            {issue && <Badge variant={issue.variant}>{issue.label}</Badge>}
          </div>
        </div>

        {/* The locked time — the owner's most actionable fact about this lead. */}
        {appointment?.status === "CONFIRMED" && appointment.scheduledFor && (
          <div className="px-3 py-2.5 bg-green-50 border border-green-200 rounded-lg space-y-1">
            <p className="text-sm font-semibold text-green-800">
              📅 Appointment confirmed — {formatSlotLabelEn(appointment.scheduledFor, new Date())}
            </p>
            <p className="text-xs text-green-700 leading-relaxed">
              {appointment.durationMins} minutes, chosen by the lead from your available times.
              We&apos;ll remind them 24 hours and 2 hours before. Reply{" "}
              <strong>cancel</strong> on WhatsApp to call it off — we&apos;ll tell them.
            </p>
          </div>
        )}

        {/* Offered but undecided — explains why the lead has gone quiet. */}
        {appointment?.status === "PROPOSED" && (
          <div className="px-3 py-2.5 bg-amber-50 border border-amber-200 rounded-lg space-y-1">
            <p className="text-sm font-semibold text-amber-800">⏳ Waiting for them to pick a time</p>
            <p className="text-xs text-amber-700 leading-relaxed">
              We offered{" "}
              {Array.isArray(appointment.proposedSlots) ? appointment.proposedSlots.length : 0} times
              and they haven&apos;t chosen yet. Nothing is booked, so you can still just call them.
            </p>
          </div>
        )}

        {/* Why no auto-response went out + the one manual step that fixes it */}
        {issue && (
          <ContactIssueNotice
            label={issue.label}
            detail={issue.detail}
            action={issue.action}
            variant={issue.variant}
            email={lead.phone ? null : lead.email}
          />
        )}

        {/* Click-to-WhatsApp attribution — which ad brought this lead in */}
        {adHeadline && (
          <div className="px-3 py-2 bg-blue-50 border-l-[3px] border-blue-300 rounded-r-lg text-sm text-blue-900 leading-relaxed">
            <span className="font-semibold text-blue-600 text-xs uppercase tracking-wide">From ad: </span>
            {adHeadline}
          </div>
        )}

        {/* AI reason */}
        {aiReason && (
          <div className="px-3 py-2 bg-gray-50 border-l-[3px] border-gray-300 rounded-r-lg text-sm text-gray-700 leading-relaxed">
            <span className="font-semibold text-gray-500 text-xs uppercase tracking-wide">Why: </span>
            {aiReason}
          </div>
        )}

        {/* Call + WhatsApp */}
        {lead.phone && (
          <div className="space-y-2">
            <a
              href={`tel:${lead.phone.replace(/\s/g, "")}`}
              title="Opens your phone&apos;s dialer — tap this on your mobile, not on a laptop"
              className="flex items-center justify-center gap-2 w-full min-h-[48px] rounded-lg bg-brand hover:bg-brand-dark active:scale-[.98] text-white font-bold text-sm transition-colors"
            >
              📞 {lead.phone}
            </a>
            <a
              href={waLink(lead.phone)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 w-full min-h-[44px] rounded-lg bg-white hover:bg-canvas active:scale-[.98] border border-border text-ink font-semibold text-sm transition-colors"
            >
              💬 WhatsApp
            </a>
            {/* Said once, on the one screen with room for it. Call is a tel:
                link — it hands the number to the phone's dialer. On a laptop
                the browser has nothing to hand it to, so an owner testing at
                their desk reads a working button as a dead one. */}
            <p className="text-xs text-gray-400 text-center pt-0.5">
              Call opens your phone&rsquo;s dialer — use it from your mobile.
            </p>
          </div>
        )}

        {/* No phone → owner must email this lead themselves. Only shown when no
            pipeline issue was recorded (otherwise the notice above already says so). */}
        {!issue && !lead.phone && lead.email && (
          <ContactIssueNotice
            label="📧 No phone number"
            detail="No phone number was captured for this lead, so we couldn't auto-respond on WhatsApp."
            action="Reach out from your own business email:"
            variant="suspect"
            email={lead.email}
          />
        )}

        {/* Email + timestamps */}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-400">
          {lead.email && <span className="truncate">{lead.email}</span>}
          <span>Received <strong className="text-gray-600">{fmtDateTime(lead.createdAt)}</strong></span>
          {responseMs !== null && (
            <span>
              First reply <strong className="text-valid">{fmtSeconds(responseMs)}</strong>
            </span>
          )}
        </div>
      </Card>

      {/* ── Status controls ──────────────────────────────────────────────── */}
      <div>
        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Status</p>
        <div className="flex flex-wrap gap-2">
          {STATUS_OPTIONS.map(({ value, label }) => {
            const isActive = lead.status === value;
            return (
              <form
                key={value}
                action={async () => {
                  "use server";
                  await updateLeadStatus(leadId, value, targetOrgId);
                }}
              >
                <button
                  type="submit"
                  className={cn(
                    "px-3.5 py-1.5 rounded-full text-sm font-medium border transition-all active:scale-[.97]",
                    isActive
                      ? STATUS_ACTIVE[value]
                      : "bg-white border-border text-gray-500 hover:bg-canvas hover:text-ink",
                  )}
                >
                  {label}
                </button>
              </form>
            );
          })}
        </div>
      </div>

      {/* ── Re-assign ────────────────────────────────────────────────────── */}
      {canReassign && orgUsers.length > 1 && (
        <div>
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
            Assigned to
          </p>
          <ReassignSelect
            leadId={leadId}
            currentUserId={lead.assignedToId ?? null}
            users={orgUsers}
          />
        </div>
      )}

      {/* ── Conversation ─────────────────────────────────────────────────── */}
      <div>
        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">
          Conversation{messages.length > 0 ? ` · ${messages.length}` : ""}
        </p>

        {messages.length === 0 ? (
          <Card className="text-center py-8 text-sm text-gray-400">
            No messages yet.
          </Card>
        ) : (
          <div className="space-y-2.5">
            {messages.map((msg) => (
              <ChatBubble
                key={msg.id}
                direction={msg.direction === "OUTBOUND" ? "outbound" : "inbound"}
                body={msg.body}
                channel={msg.channel}
                time={fmtTime(msg.sentAt)}
                label={msg.direction === "OUTBOUND" ? senderLabel(msg.metadata) : undefined}
              />
            ))}
          </div>
        )}

        {/* Human takeover — the AI is standing back on this lead (humanTakeover.ts) */}
        {lead.aiPausedAt && (
          <div className="mt-3 px-3 py-2.5 bg-blue-50 border border-blue-200 rounded-lg space-y-2">
            <p className="text-sm font-semibold text-blue-900">
              🙋 You&apos;re handling this lead — the AI is paused
            </p>
            <p className="text-xs text-blue-800 leading-relaxed">
              Paused {fmtDateTime(lead.aiPausedAt)} because{" "}
              {TAKEOVER_VIA[lead.aiPausedReason ?? ""] ?? "you replied to them"}. Their messages
              still appear here, but the AI won&apos;t answer, score them or send reminders until
              you hand it back — here, or by replying <strong>ai on</strong> on WhatsApp.
            </p>
            <p className="text-xs text-blue-800 leading-relaxed">
              {handBackMinutes > 0
                ? `If they write and you don't reply within ${handBackMinutes} min, the AI takes over again automatically.`
                : "Automatic hand-back is off, so the AI stays paused until you hand it back."}
            </p>
            <form
              action={async () => {
                "use server";
                await resumeAiOnLead(leadId, targetOrgId);
              }}
            >
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-full text-sm font-semibold border border-blue-300 bg-white text-blue-800 hover:bg-blue-100 active:scale-[.97] transition-all"
              >
                Let AI continue
              </button>
            </form>
          </div>
        )}

        {/* Compose */}
        <ComposeBox leadId={leadId} targetOrgId={targetOrgId} />
      </div>

      {/* ── Follow-up timeline ───────────────────────────────────────────── */}
      {followUpSteps.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
            Follow-up sequence
          </p>
          <Card padding="none" className="divide-y divide-gray-50">
            {followUpSteps.map((step) => {
              const sent      = step.sentAt !== null;
              const cancelled = step.cancelledAt !== null;

              return (
                <div
                  key={step.step}
                  className={cn(
                    "flex items-center justify-between px-4 py-3",
                    cancelled && "opacity-55",
                  )}
                >
                  <div className="text-sm">
                    <span className="font-semibold text-ink">Step {step.step + 1}</span>
                    <span className="text-gray-400 ml-2 text-xs">
                      {sent
                        ? `Sent ${fmtTime(step.sentAt!)}`
                        : cancelled
                        ? `Cancelled ${fmtDateTime(step.cancelledAt!)}`
                        : `Due ${fmtRelative(step.scheduledFor)}`}
                    </span>
                  </div>
                  <Badge
                    variant={sent ? "active" : cancelled ? "cancelled" : "pending-pay"}
                  >
                    {sent ? "Sent" : cancelled ? "Cancelled" : "Pending"}
                  </Badge>
                </div>
              );
            })}
          </Card>

          {followUpSteps.some((s) => !s.sentAt && !s.cancelledAt) && (
            <p className="text-xs text-gray-400 mt-2">
              Pending steps fire automatically. A lead reply cancels remaining steps.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
