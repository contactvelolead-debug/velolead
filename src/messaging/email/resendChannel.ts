import { Resend } from "resend";
import { env } from "@/lib/env";
import type { MessageChannel, SendOptions, SendResult } from "../MessageChannel";

// Singleton — one client per process.
let _resend: Resend | null = null;
function getClient(): Resend {
  if (!env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not set");
  return (_resend ??= new Resend(env.RESEND_API_KEY));
}

export const emailChannel: MessageChannel = {
  name: "email",

  async send({ to, body, subject, leadId }: SendOptions): Promise<SendResult> {
    if (!to.email) throw new Error("emailChannel: lead has no email address");
    if (!env.RESEND_FROM_EMAIL) throw new Error("RESEND_FROM_EMAIL is not set");

    // No X-Velolead-Lead-Id header: it leaked internal lead IDs to recipients and
    // the inbound-reply webhook trusted it (spoofable). Inbound email replies are
    // now matched by verified sender address instead — see api/replies/email.
    void leadId;
    const { data, error } = await getClient().emails.send({
      from: env.RESEND_FROM_EMAIL,
      to:   to.email,
      subject: subject ?? "We've received your enquiry",
      text: body,
    });

    if (error) throw new Error(`Resend error: ${error.message}`);

    return { channelMessageId: data?.id };
  },
};
