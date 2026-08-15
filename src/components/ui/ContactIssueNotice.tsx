import { cn } from "@/lib/cn";
import type { ContactIssueVariant } from "@/core/leads/contactIssue";

export interface ContactIssueNoticeProps {
  /** Short pill label, e.g. "⚠ No phone". */
  label:   string;
  /** What happened. */
  detail:  string;
  /** What the owner should do next. */
  action:  string;
  /** "blocked" renders red (nothing will happen automatically), otherwise amber. */
  variant: ContactIssueVariant;
  /** Optional mailto CTA — shown when the lead has an email we can hand over. */
  email?:  string | null;
  className?: string;
}

const TONES = {
  blocked: {
    box:    "bg-red-50 border-red-200",
    title:  "text-red-800",
    body:   "text-red-700",
    link:   "text-red-900",
  },
  warn: {
    box:    "bg-amber-50 border-amber-200",
    title:  "text-amber-800",
    body:   "text-amber-700",
    link:   "text-amber-900",
  },
} as const;

/**
 * Explains why a lead got no automatic first message, and what to do about it.
 *
 * The pipeline never drops a lead — but when it cannot send (no phone, templates
 * unapproved, billing paused, cap reached) the lead used to appear with no
 * response and no reason. This turns that silence into one clear next action.
 */
export function ContactIssueNotice({
  label,
  detail,
  action,
  variant,
  email,
  className,
}: ContactIssueNoticeProps) {
  const tone = variant === "blocked" ? TONES.blocked : TONES.warn;

  return (
    <div className={cn("rounded-lg border p-3 space-y-1.5", tone.box, className)}>
      <p className={cn("text-xs font-semibold", tone.title)}>{label}</p>
      <p className={cn("text-xs leading-relaxed", tone.body)}>{detail}</p>
      <p className={cn("text-xs font-medium leading-relaxed", tone.title)}>{action}</p>
      {email && (
        <a
          href={`mailto:${email}`}
          className={cn("inline-block text-sm font-semibold underline break-all", tone.link)}
        >
          {email}
        </a>
      )}
    </div>
  );
}
