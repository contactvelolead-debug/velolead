// Job name constants and payload types — one source of truth.
import type { WhatsAppReferral } from "@/sources/whatsapp/whatsappInboundSource";

export const JOB_NAMES = {
  HANDLE_NEW_LEAD:    "handle-new-lead",
  FETCH_META_LEAD:    "fetch-meta-lead",
  QUALIFY_LEAD:       "qualify-lead",
  // alertSalesperson() is still called DIRECTLY from qualifyLead (fast path — the
  // owner must hear about a HOT lead in seconds). This job exists only as the
  // retry lane for when that direct call fails: the lead's own reply must never
  // be held hostage to the owner's alert channel being broken.
  ALERT_OWNER:        "alert-owner",
  PROCESS_OWNER_CMD:  "process-owner-cmd",  // owner WhatsApp command → status change or relay
  NUDGE_OWNER:        "nudge-owner",         // re-ping owner about a HOT lead until they handle it
  POLL_INDIAMART:     "poll-indiamart",      // scheduled every 30 min by worker startup
  SEND_FOLLOW_UP:     "send-follow-up",      // timed follow-up reminder (startAfter in pg-boss)
  PRUNE_EVENTS:       "prune-events",        // daily cron — deletes Event rows past retention
  SEND_WARM_DIGEST:   "send-warm-digest",    // daily cron — one WARM-lead summary per org
  SCREEN_INBOUND:     "screen-inbound",      // is this unknown WhatsApp sender a customer?
  SEND_APPOINTMENT_REMINDER: "send-appointment-reminder", // -24h / -2h before a booked slot
  SEND_DAILY_AGENDA:  "send-daily-agenda",   // daily cron — the owner's booked day
  RECONCILE_BILLING:  "reconcile-billing",   // daily cron — Razorpay subs with no local row
  // Human takeover (src/core/leads/humanTakeover.ts):
  TAKEOVER_NOTICE:    "takeover-notice",     // tell the owner on WhatsApp the AI paused, and how to resume
  HAND_BACK_CHECK:    "hand-back-check",     // safety net: customer waited N min unanswered → AI resumes
  RESUME_PAUSED_LEADS: "resume-paused-leads", // plan active again → contact leads kept during the pause
  // Meta templates Velolead provisions (src/core/org/metaTemplateSync.ts):
  SYNC_META_TEMPLATES: "sync-meta-templates", // create missing templates, record approval, for one org
  POLL_META_TEMPLATES: "poll-meta-templates", // cron — fallback for a status webhook that never came
} as const;

export type JobName = (typeof JOB_NAMES)[keyof typeof JOB_NAMES];

export interface HandleNewLeadPayload    {
  leadId: string;
  templateWaitAttempt?: number;
  /** Lead messaged US first (CTWA/wa.me/QR) — session already open, so skip the
   *  first-contact template entirely and let qualifyLead reply free-form. */
  originatedInbound?: boolean;
  /** Inbound screener judged this sender not to be a customer — keep the lead,
   *  send nothing automatically. */
  screenedOut?: boolean;
}
export interface FetchMetaLeadPayload    { leadgenId: string; pageId: string; formId?: string }
export interface QualifyLeadPayload      { leadId:    string }
export interface AlertOwnerPayload       { leadId:    string }
export interface NudgeOwnerPayload       { leadId:    string; attempt: number }
export interface SendFollowUpPayload     { followUpStepId: string }
export interface TakeoverNoticePayload   { leadId:    string }
export interface HandBackCheckPayload    { leadId:    string }
export interface ResumePausedLeadsPayload { orgId:    string }
export interface SyncMetaTemplatesPayload { orgId:    string }

/** One appointment reminder. `kind` also picks which at-most-once column guards it. */
export interface SendAppointmentReminderPayload {
  appointmentId: string;
  kind:          "T24" | "T2";
}

/** One inbound WhatsApp message from a number with no lead yet, awaiting screening.
 *  The message rides in the payload rather than the DB — a rejected message needs
 *  no storage, and a Message row can't exist before its Lead does. */
export interface ScreenInboundPayload {
  orgId:              string;
  fromPhone:          string;
  text:               string;
  senderName?:        string | null;
  providerMessageId?: string | null;
  referral?:          WhatsAppReferral | null;
}
export interface ProcessOwnerCmdPayload  {
  orgId:        string;
  /** null when the command could not be tied to a lead — the worker then replies
   *  with guidance instead of guessing and mutating the wrong lead. */
  leadId:       string | null;
  command:      string; // raw text from owner
  ownerPhone:   string; // phone to send ack back to
  /** How leadId was resolved: "quote" = owner quoted our alert (exact),
   *  "recent" = inferred from the single lead in play (ack says so explicitly). */
  matchedBy?:   "quote" | "recent";
  /** Present when leadId is null because several leads were in play. */
  candidates?:  { id: string; name: string | null }[];
  /** WhatsApp id of the message the owner QUOTED, if any — lets "ai on" find the
   *  lead whose pause notice they replied to (findPausedLeadForOwner). */
  contextMessageId?: string;
}

// ── Owner-nudge cadence ───────────────────────────────────────────────────────
// A HOT lead re-pings the owner until they handle it (mark it won/lost/called) or
// the attempt budget runs out — so a hot lead is never missed. Interval, attempt
// budget and quiet hours are PER-ORG and resolved from Organization.config.nudge;
// see @/core/org/nudgeConfig for the defaults and the single source of truth.
