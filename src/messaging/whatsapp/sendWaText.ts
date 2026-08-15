/**
 * Free-form WhatsApp text sender (a "session" message, NOT a pre-approved template).
 *
 * WhatsApp only allows free-form text within the 24-hour customer-service window —
 * i.e. within 24h of the recipient's last inbound message. Callers MUST check the
 * window themselves; this helper just performs the send.
 *
 * Returns the WhatsApp message id (wamid) on success, or undefined if WhatsApp is
 * not configured or the send failed. Never throws — failures are logged.
 *
 * Extracted from processOwnerCommand.ts so the qualify-lead pipeline can reuse the
 * exact same sender for AI replies to leads.
 */
import { logger } from "@/lib/logger";
import { resolveWaTransport, type WhatsAppSendCreds } from "./waCreds";
import { getProvider } from "./providers";

/**
 * Send a free-form WhatsApp text. Prefers the sending org's OWN creds; falls back
 * to global env (dev/test) only when no per-org creds are given. Returns undefined
 * (logged, never throws) when WhatsApp is not configured or the send failed.
 */
export async function sendWAText(
  to: string,
  body: string,
  creds?: WhatsAppSendCreds | null,
): Promise<string | undefined> {
  // Guard here (not in the provider) so a missing-creds skip stays SILENT, exactly
  // as before — the caller logs+skips. A real send failure still warns below.
  if (!resolveWaTransport(creds)) return undefined;
  try {
    const { messageId } = await getProvider(creds).sendText({ to, text: body });
    return messageId;
  } catch (err) {
    logger.warn({ to, err: String(err) }, "sendWAText failed");
    return undefined;
  }
}
