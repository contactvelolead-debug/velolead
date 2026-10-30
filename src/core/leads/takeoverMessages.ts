/**
 * Pure text for the human-takeover flow — no database, no queue, so it can be
 * unit-tested without opening a connection (importing @/queue/boss starts pg-boss).
 */
import { cleanLeadName } from "@/core/leads/leadName";

/** What the dashboard shows for an owner echo with no text body. */
export function echoBody(text: string | null, messageType: string): string {
  const t = text?.trim();
  if (t) return t;
  return `[${messageType || "message"} sent from your WhatsApp app]`;
}

/** The owner-facing "AI paused" notice. */
export function buildTakeoverNotice(leadName: string | null, handBackMinutes: number): string {
  const who = cleanLeadName(leadName) ?? "this lead";
  const lines = [
    `✋ AI paused for *${who}* — you're handling them now.`,
    "",
    `Reply *ai on* to this message to hand ${who} back to the AI.`,
  ];
  if (handBackMinutes > 0) {
    lines.push(`If ${who} writes and you don't reply within ${handBackMinutes} min, the AI will take over again.`);
  }
  return lines.join("\n");
}
