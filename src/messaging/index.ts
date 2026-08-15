/**
 * Channel resolver — picks the channel used to message a LEAD.
 *
 * Leads are messaged over WhatsApp only (CLAUDE.md differentiator #2). There is
 * deliberately no SMS or email fallback TO a lead:
 *   • emailing a lead from Velolead's shared address is confusing when the lead
 *     belongs to someone else's business, and
 *   • Indian SMS cannot originate from the owner's own number.
 * A phone-less lead is surfaced in the dashboard as "email this lead yourself".
 *
 * emailChannel still exists and is used — but for notifying the OWNER
 * (alertSalesperson fallback, warm digest, team invites), never the lead.
 */
import type { MessageChannel } from "./MessageChannel";
import { emailChannel }    from "./email/resendChannel";
import { whatsappChannel } from "./whatsapp/cloudApiChannel";
import { hasWhatsApp, type WhatsAppSendCreds } from "./whatsapp/waCreds";

/**
 * Pick the best channel for a lead. WhatsApp is available when the SENDING ORG has
 * its own creds (preferred) OR global env is configured (dev/test) — pass the org's
 * creds (from getOrgWhatsAppCreds) so a per-org number drives the WhatsApp-first
 * priority even when no env is set.
 */
export function resolveChannel(
  lead: { email?: string | null; phone?: string | null },
  waCreds?: WhatsAppSendCreds | null,
): MessageChannel {
  // Leads are auto-responded ONLY via WhatsApp (the owner's OWN number — clean
  // identity). There is deliberately NO SMS or email fallback to a lead: emailing a
  // lead from Velolead's shared address (when the lead belongs to another business)
  // is confusing, and India SMS can't come from the owner's number. A phone-less
  // lead is instead handled by the pipeline as "email this lead yourself".
  if (lead.phone && hasWhatsApp(waCreds)) {
    return whatsappChannel;
  }

  throw new Error(
    `No WhatsApp channel for this lead (phone=${lead.phone ?? "—"}). ` +
    `Leads are messaged only via WhatsApp; a phone-less lead is flagged for manual email.`,
  );
}

export { emailChannel, whatsappChannel };
