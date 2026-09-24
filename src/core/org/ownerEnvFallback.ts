/**
 * The deployment-wide owner number and alert email are DEVELOPMENT ONLY.
 *
 * `resolveOwnerWhatsappNumber(config, envDefault)` falls back to whatever it is
 * handed, and every pipeline step handed it `env.OWNER_WHATSAPP_NUMBER`. For a
 * solo customer that is merely wrong. For an agency it is a cross-tenant leak:
 * a client business is created with no users and no config, so if the agency has
 * not yet filled in that client's owner number — it is one line on a six-item
 * checklist — the client's HOT lead alert resolves to the deployment number and
 * is delivered, from the client's own WhatsApp, to whoever operates Velolead.
 * The client never hears about the lead, and someone else's customer's name,
 * phone and enquiry land on a stranger's phone.
 *
 * `env.SALESPERSON_ALERT_EMAIL` is the same hazard on the email fallback, and it
 * is reached sooner: the rep → org-admin → env chain has no rep and no admin for
 * a client org, because a client org has no users at all.
 *
 * This is the same decision `resolveWaTransport` already makes for the sending
 * number (see waCreds.ts): in production there is no deployment-wide identity,
 * so return nothing and let the caller fail closed. Every caller here already
 * handles "no owner channel" by writing a FAILED event against the lead, which
 * leaves it visibly stuck in the dashboard — the behaviour CLAUDE.md asks for.
 * Nothing in the env schema stops these being set in production, so the guard
 * has to live in code.
 */

import { env } from "@/lib/env";

function devOnly(value: string): string {
  return process.env.NODE_ENV === "production" ? "" : value;
}

/** Owner WhatsApp number to fall back to when an org has not set its own. */
export function ownerWhatsappEnvDefault(): string {
  return devOnly(env.OWNER_WHATSAPP_NUMBER);
}

/** Alert email to fall back to when an org has no rep and no admin. */
export function ownerAlertEmailEnvDefault(): string {
  return devOnly(env.SALESPERSON_ALERT_EMAIL);
}
