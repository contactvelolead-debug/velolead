/**
 * "Why wasn't this lead contacted?" — turns pipeline Events into owner-facing copy.
 *
 * The pipeline is careful never to DROP a lead: when it cannot send the first
 * message it keeps the lead and writes an Event explaining why (FAILED with a
 * reason, OUTREACH_PAUSED_BILLING, FAIR_USE_CAP_REACHED). None of that was ever
 * rendered, so the owner saw a lead sitting in the list with no auto-response and
 * no explanation — which reads as "this product is broken" rather than "this lead
 * needs one manual step". This module is the translation layer.
 *
 * Pure mapping + one org-scoped query. No sends, no writes.
 */
import { db } from "@/db/prisma";

/** Event types that explain a missing/paused auto-response, newest wins. */
const ISSUE_EVENT_TYPES = ["FAILED", "OUTREACH_PAUSED_BILLING", "FAIR_USE_CAP_REACHED"] as const;

/** A later send or customer reply proves these are over, so the badge must clear. */
const RESOLVING_EVENT_TYPES = ["RESPONSE_SENT", "REPLY_RECEIVED"] as const;
const RESOLVABLE_REASONS = new Set(["send_failed", "delivery_failed", "non_text_message", "enqueue_failed"]);

/**
 * Severity of a contact issue. Deliberately NOT `BadgeVariant` — core/ stays
 * framework-agnostic and must not import from components/. These two names are a
 * subset of BadgeVariant, so the UI can pass them straight through.
 *   "blocked" — nothing will happen automatically until the owner acts
 *   "suspect" — degraded, but recoverable on its own or with one manual step
 */
export type ContactIssueVariant = "blocked" | "suspect";

export interface ContactIssue {
  /** Short pill label for the leads list. */
  label:   string;
  /** One-line explanation of what actually happened. */
  detail:  string;
  /** What the owner should do about it — always actionable, never a dead end. */
  action:  string;
  variant: ContactIssueVariant;
}

/** FAILED events carry a `reason` in meta; each maps to specific owner guidance. */
const FAILED_REASONS: Record<string, ContactIssue> = {
  no_phone_manual_email: {
    label:   "⚠ No phone",
    detail:  "This lead arrived without a phone number, so we could not auto-respond on WhatsApp.",
    action:  "Email this lead yourself from your business address.",
    variant: "suspect",
  },
  templates_not_approved: {
    label:   "⚠ Templates pending",
    detail:  "Your WhatsApp templates were still awaiting Meta approval when this lead came in, so first contact was skipped.",
    action:  "Check approval under Settings → Channels, then message this lead manually.",
    variant: "suspect",
  },
  no_contactable_channel: {
    label:   "⚠ Not contactable",
    detail:  "No usable WhatsApp channel was available for this lead.",
    action:  "Connect your WhatsApp number under Settings → Channels, then reach out manually.",
    variant: "blocked",
  },
  lead_opted_out: {
    label:   "🚫 Opted out",
    detail:  "This person replied STOP, so we will never message them from your WhatsApp number again.",
    action:  "Only contact them if they ask you to — messaging an opted-out number risks your number being reported.",
    variant: "blocked",
  },
  not_an_enquiry: {
    label:   "💬 Not an enquiry",
    detail:  "This message didn't look like a sales enquiry, so no automatic reply was sent.",
    action:  "If they are a customer, open the conversation and reply — we'll take it from there.",
    variant: "suspect",
  },
  enqueue_failed: {
    label:   "⚠ Not contacted",
    detail:  "This lead was saved, but a brief system problem stopped its first message from being queued.",
    action:  "Call this lead now. Their details are safe.",
    variant: "blocked",
  },
  send_failed: {
    label:   "⚠ Message not sent",
    detail:  "Our first WhatsApp message to this lead failed to send. We retry for about 15 minutes, then stop.",
    action:  "Call this lead now, and check your WhatsApp connection under Settings → Channels.",
    variant: "blocked",
  },
  delivery_failed: {
    label:   "⚠ Not delivered",
    detail:  "WhatsApp accepted a message for this lead but could not deliver it. The number may not be on WhatsApp.",
    action:  "Call this lead instead of waiting for a reply.",
    variant: "blocked",
  },
  non_text_message: {
    label:   "🎤 Voice note or media",
    detail:  "This person sent a voice note, photo or file. The AI cannot read those, so it did not reply.",
    action:  "Call them, or open this lead and ask them to type their question.",
    variant: "suspect",
  },
  facebook_link_only: {
    label:   "⚠ Details in Meta",
    detail:  "Facebook sent a notification without the lead's contact details.",
    action:  "Open this lead in Meta Business Suite, or enable full-data lead emails.",
    variant: "suspect",
  },
};

const GENERIC_FAILED: ContactIssue = {
  label:   "⚠ Not contacted",
  detail:  "Automatic first contact did not complete for this lead.",
  action:  "Reach out manually — the lead's details are safe and shown above.",
  variant: "blocked",
};

const BILLING_PAUSED: ContactIssue = {
  label:   "⏸ Outreach paused",
  detail:  "Your subscription is not active, so automated messages are paused. The lead was still captured.",
  action:  "Reactivate your plan on the Billing page. Leads from the last 7 days are then contacted automatically; call older ones yourself.",
  variant: "blocked",
};

const CAP_REACHED: ContactIssue = {
  label:   "⏸ Monthly cap",
  detail:  "You have passed your plan's monthly lead allowance, so auto-responses are paused.",
  action:  "Upgrade your plan on the Billing page, and leads from the last 7 days are contacted automatically. Call older ones yourself.",
  variant: "suspect",
};

/** Map one Event row to owner-facing copy. */
function toIssue(type: string, meta: unknown): ContactIssue {
  if (type === "OUTREACH_PAUSED_BILLING") return BILLING_PAUSED;
  if (type === "FAIR_USE_CAP_REACHED")    return CAP_REACHED;

  const reason = (meta as { reason?: unknown } | null)?.reason;
  if (typeof reason === "string" && FAILED_REASONS[reason]) return FAILED_REASONS[reason];
  return GENERIC_FAILED;
}

/**
 * Current issue per lead from events sorted newest first. The newest issue wins,
 * unless a newer send or reply has already resolved it.
 */
export function pickContactIssues(
  events: { leadId: string; type: string; meta: unknown }[],
): Map<string, ContactIssue> {
  const out = new Map<string, ContactIssue>();
  const resolved = new Set<string>();
  const sent = new Set<string>();
  for (const ev of events) {
    if ((RESOLVING_EVENT_TYPES as readonly string[]).includes(ev.type)) {
      resolved.add(ev.leadId);
      if (ev.type === "RESPONSE_SENT") sent.add(ev.leadId);
      continue;
    }
    if (out.has(ev.leadId)) continue;
    // A pause is only over once we have actually messaged them. A reply does not end it.
    if (ev.type !== "FAILED" && sent.has(ev.leadId)) continue;
    const reason = (ev.meta as { reason?: unknown } | null)?.reason;
    if (resolved.has(ev.leadId) && typeof reason === "string" && RESOLVABLE_REASONS.has(reason)) continue;
    out.set(ev.leadId, toIssue(ev.type, ev.meta));
  }
  return out;
}

/**
 * Latest contact issue per lead, for a batch of leads. Org-scoped: the query
 * carries orgId itself rather than trusting the caller's lead list.
 *
 * Returns an empty Map for an empty input so callers need no special-casing.
 */
export async function getContactIssues(
  orgId: string,
  leadIds: string[],
): Promise<Map<string, ContactIssue>> {
  if (leadIds.length === 0) return new Map();

  const events = await db.event.findMany({
    where:   { orgId, leadId: { in: leadIds }, type: { in: [...ISSUE_EVENT_TYPES, ...RESOLVING_EVENT_TYPES] } },
    orderBy: { createdAt: "desc" },
    select:  { leadId: true, type: true, meta: true },
  });

  return pickContactIssues(events);
}

/** Single-lead convenience wrapper for the lead detail page. */
export async function getContactIssue(
  orgId: string,
  leadId: string,
): Promise<ContactIssue | null> {
  return (await getContactIssues(orgId, [leadId])).get(leadId) ?? null;
}
