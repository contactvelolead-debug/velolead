/**
 * Canonical default WhatsApp template copy — ONE source of truth.
 *
 * Two very different consumers must never drift apart:
 *   • gupshupOnboarding.ts — SUBMITS these bodies to Gupshup/Meta for approval, so
 *     this file literally defines what a Gupshup-onboarded org sends.
 *   • cloudApiChannel.ts   — stores a representative copy of the delivered text on
 *     the Message row (Meta only returns a message id, never the rendered body).
 *
 * ── Why the lead-reply template ends with a QUESTION ─────────────────────────
 * The whole pipeline downstream of first contact is reply-driven: qualifyLead only
 * runs on an inbound message, classification only happens there, and the owner is
 * only alerted for a HOT classification. A first message that closes with "our team
 * will contact you shortly" gives the lead no reason to answer — so the lead never
 * replies, is never classified, and the owner is never alerted. Every default body
 * here therefore ends with an explicit question plus a "reply here" cue.
 *
 * Placeholders are WhatsApp-style {{1}}, {{2}}, … and MUST stay in the same order
 * as the bodyParams each call site passes:
 *   leadReply            → [leadName]                              (cloudApiChannel)
 *   followUp             → [leadName]                              (sendFollowUp)
 *   ownerAlert           → [name, phone, enquirySnippet, viewUrl]  (alertSalesperson)
 *   appointmentConfirmed → [leadName, slotLabel]                   (confirmAppointment)
 *   appointmentReminder  → [leadName, slotLabel]                   (sendAppointmentReminder)
 *
 * ── CORE vs BOOKING — read before adding a template ──────────────────────────
 * summarizeTemplateStatus() decides whether an org's WhatsApp is "ready", and
 * templatesPending() uses that to DEFER first contact for every new lead. If
 * booking templates counted towards readiness, adding them would flip every
 * already-approved org back to "pending" and delay their leads until Meta
 * approved two templates they may never use.
 *
 * So the split below is load-bearing, not cosmetic:
 *   CORE_TEMPLATE_KEYS    — without these the product cannot send at all.
 *                           Readiness gates on these, and ONLY these.
 *   BOOKING_TEMPLATE_KEYS — Phase 1 appointment templates. Submitted for
 *                           approval alongside the others, but they NEVER gate
 *                           readiness. While they are pending, booking still
 *                           works; only the out-of-window reminder goes quiet.
 */

export type TemplateKey =
  | "leadReply"
  | "followUp"
  | "ownerAlert"
  | "appointmentConfirmed"
  | "appointmentReminder";

/** Templates without which Velolead cannot send at all. Readiness gates on these. */
export const CORE_TEMPLATE_KEYS = ["leadReply", "followUp", "ownerAlert"] as const;

/** Phase 1 booking templates. Submitted for approval, but never gate readiness. */
export const BOOKING_TEMPLATE_KEYS = ["appointmentConfirmed", "appointmentReminder"] as const;

export type CoreTemplateKey = (typeof CORE_TEMPLATE_KEYS)[number];

export interface DefaultTemplate {
  key: TemplateKey;
  /** WhatsApp template name registered with the provider. */
  elementName: string;
  /** Body with {{1}}, {{2}}, … placeholders. */
  content: string;
  /** Example value per placeholder, in order (Gupshup requires an `example`). */
  samples: string[];
}

export const DEFAULT_TEMPLATES: readonly DefaultTemplate[] = [
  {
    key: "leadReply",
    elementName: "velolead_lead_reply",
    // Ends with a question + an explicit "reply here" cue so the lead actually
    // answers — that reply is what triggers qualification and the owner alert.
    content:
      "Namaste {{1}}! 🙏 Aapki enquiry hamein mil gayi hai. Taaki hum aapki sahi help kar sakein — bataiye, aap exactly kya dhoondh rahe hain? Bas yahin reply kar dijiye 👇",
    samples: ["Rahul"],
  },
  {
    key: "followUp",
    elementName: "velolead_follow_up",
    content:
      "Hi {{1}}! 😊 Bas ek chhota sa reminder — aapki requirement ke baare mein thoda bata dijiye, hum turant help kar denge. Kya aap abhi baat kar sakte hain?",
    samples: ["Rahul"],
  },
  {
    key: "ownerAlert",
    elementName: "velolead_owner_alert",
    // Must not end on a variable, and needs enough words around its four variables:
    // Meta refuses both (errors 2388299 and 2388293). Orgs already holding this
    // template name keep their registered copy, because creation skips existing names.
    content:
      "🔥 Naya lead aaya hai: {{1}}\nPhone number: {{2}}\nLead ka message: {{3}}\nPoori details yahan dekhein: {{4}}\nJaldi call karke baat kar lijiye.",
    samples: ["Rahul Sharma", "919876543210", "Need 2BHK in Pune", "https://app.velolead.in/leads/abc123"],
  },
  // ── Booking (Phase 1) ──────────────────────────────────────────────────────
  // Submitted together so Meta approves both in ONE round-trip instead of two.
  // Neither gates readiness — see the CORE vs BOOKING note at the top.
  {
    key: "appointmentConfirmed",
    elementName: "velolead_appointment_confirmed",
    // Used only when the lead's 24h window has closed by the time we confirm.
    // Inside the window the confirmation goes out as free-form text — same fixed
    // wording, zero cost. Either way the copy is FIXED, never AI-generated:
    // this is the one message that creates an obligation.
    content:
      "✅ Confirm ho gaya! {{1}}, aapka time fix hai: {{2}}. Hum aapko us waqt contact karenge. Koi change chahiye toh yahin reply kar dijiye.",
    samples: ["Rahul", "aaj 7:00 PM"],
  },
  {
    key: "appointmentReminder",
    elementName: "velolead_appointment_reminder",
    // The -24h reminder falls OUTSIDE WhatsApp's 24h session window, so it can
    // only ever be a template — which is why this must exist before reminders
    // can run. Until it is approved, sendAppointmentReminder logs and skips.
    content: "⏰ Reminder: {{1}}, aapka time {{2}} par set hai. Milte hain!",
    samples: ["Rahul", "kal 7:00 PM"],
  },
] as const;

/** Look up one default template by kind. */
export function getDefaultTemplate(key: TemplateKey): DefaultTemplate {
  const t = DEFAULT_TEMPLATES.find((d) => d.key === key);
  // Unreachable — DEFAULT_TEMPLATES covers every TemplateKey — but typed safely.
  if (!t) throw new Error(`getDefaultTemplate: unknown template key "${key}"`);
  return t;
}

/**
 * Fill {{1}}, {{2}}, … with positional params. A missing param renders as an empty
 * string rather than leaving a raw "{{2}}" in text shown to a user.
 */
export function renderTemplate(content: string, params: string[]): string {
  return content.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => params[Number(n) - 1] ?? "");
}

/** Fill {{1}}, {{2}}, … with the sample values to build a provider `example` string. */
export function buildTemplateExample(content: string, samples: string[]): string {
  return content.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => samples[Number(n) - 1] ?? `sample${n}`);
}
