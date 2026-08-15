/**
 * Email-to-Lead parser (the universal "forward your portal lead-emails" inbox).
 *
 * The business auto-forwards 99acres / MagicBricks / JustDial / etc. lead
 * notification emails to their unique Velolead address
 * (leads-<ingestKey>@INBOUND_EMAIL_DOMAIN). The inbound email provider POSTs
 * the parsed email to /api/webhooks/lead-email, which calls parseLeadEmail →
 * normalizeEmailLead → ingestLead. Same spine as every other source.
 *
 * Parsing strategy: portals all format their emails differently, so we hand
 * the text to Claude with a strict extract-only prompt. If the AI call fails
 * or returns unusable JSON, we FALL BACK to regex for phone/email — a lead
 * with just a phone number is still a lead. NEVER throw out of parseLeadEmail.
 */
import { callClaude } from "@/ai/llmClient";
import type { NormalizedLead } from "@/sources/LeadSource";
import { normalizePhone } from "@/core/leads/normalizePhone";
import { logger } from "@/lib/logger";

export interface ParsedLeadEmail {
  name: string | null;
  phone: string | null;
  email: string | null;
  message: string | null;
}

const SYSTEM_PROMPT =
  "Extract the prospective customer's name, phone, email, and their enquiry/message " +
  "from this forwarded lead email. Output ONLY JSON: " +
  '{"name":...,"phone":...,"email":...,"message":...}. ' +
  "Use null if a field is absent. Do NOT invent.";

const FACEBOOK_SYSTEM_PROMPT =
  "This is a forwarded Facebook Lead Ads notification email. Extract ONLY the " +
  "prospective customer's details from the lead form fields (labels are typically " +
  "'Full name', 'Email', 'Phone number', plus any custom questions). IGNORE " +
  "Facebook's own metadata, links, page/campaign/ad/form names, and email footer. " +
  'Output ONLY JSON {"name":...,"phone":...,"email":...,"message":...}, ' +
  "null if absent, do NOT invent.";

export async function parseLeadEmail(input: {
  subject?: string | null;
  text?: string | null;
  html?: string | null;
  isFacebook?: boolean;
}): Promise<ParsedLeadEmail> {
  const body = input.text?.trim() || stripHtml(input.html ?? "");
  const content = [input.subject ? `Subject: ${input.subject}` : null, body]
    .filter(Boolean)
    .join("\n\n")
    .trim();
  if (!content) return { name: null, phone: null, email: null, message: null };

  const systemPrompt = input.isFacebook ? FACEBOOK_SYSTEM_PROMPT : SYSTEM_PROMPT;

  try {
    const out = await callClaude(systemPrompt, content);
    const match = out.match(/\{[\s\S]*\}/);
    if (match) {
      const obj = JSON.parse(match[0]) as Record<string, unknown>;
      return {
        name: asString(obj.name),
        phone: asString(obj.phone),
        email: asString(obj.email),
        message: asString(obj.message),
      };
    }
    logger.warn({ sample: out.slice(0, 200) }, "parseLeadEmail: no JSON in AI output — regex fallback");
  } catch (err) {
    logger.warn({ err: String(err) }, "parseLeadEmail: AI call failed — regex fallback");
  }

  return regexFallback(content);
}

/** A phone or email salvaged by regex is enough to make the lead contactable. */
function regexFallback(content: string): ParsedLeadEmail {
  const phone = content.match(/(\+?\d[\d\s-]{8,}\d)/)?.[1] ?? null;
  const email = content.match(/[^\s<>]+@[^\s<>]+/)?.[0] ?? null;
  return { name: null, phone, email, message: null };
}

/** Claude may return a number for "phone"; coerce scalars, reject the rest. */
function asString(v: unknown): string | null {
  if (typeof v === "number") return String(v);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t && t.toLowerCase() !== "null" ? t : null;
}

export function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

// ── Normalizer ────────────────────────────────────────────────────────────────

export function normalizeEmailLead(
  parsed: ParsedLeadEmail,
  orgId: string,
  sourceId: string | null,
  providerLeadId: string,
  subject?: string | null,
  extraRaw: Record<string, unknown> = {}
): NormalizedLead {
  return {
    orgId,
    sourceId,
    providerLeadId,
    name:  parsed.name?.trim()  || null,
    email: parsed.email?.trim() || null,
    phone: normalizePhone(parsed.phone),
    rawPayload: { ...parsed, subject: subject ?? null, ...extraRaw },
  };
}
