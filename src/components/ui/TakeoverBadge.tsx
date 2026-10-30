import { Badge } from "./Badge";

/**
 * Shown on a lead a PERSON has taken over (the AI is paused — humanTakeover.ts).
 *
 * "Customer waiting" when their last message is unanswered: the AI won't reply,
 * so if the owner doesn't, nobody will (until the hand-back safety net fires).
 * Otherwise a quiet "You're handling". Used by both lead lists, so the owner's
 * and the agency's screens say the same thing.
 */
export function TakeoverBadge({ waitingSince }: { waitingSince: Date | null }) {
  if (waitingSince) {
    const mins = Math.max(0, Math.floor((Date.now() - waitingSince.getTime()) / 60_000));
    const waited = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} hr`;
    return <Badge variant="blocked" icon="⏳">Customer waiting · {waited}</Badge>;
  }
  return <Badge variant="new" icon="🙋">You&apos;re handling</Badge>;
}
