import { requireOrg } from "@/auth/requireOrg";
import { env } from "@/lib/env";
import { PageHeader, Card, Badge } from "@/components/ui";
import type { BadgeVariant } from "@/components/ui";
import { db } from "@/db/prisma";
import { resolveOwnerWhatsappNumber, ownerNumberIsBusinessNumber } from "@/core/org/ownerNotify";
import { ownerWhatsappEnvDefault } from "@/core/org/ownerEnvFallback";

export const dynamic = "force-dynamic";

// Grammar mirrors src/core/pipeline/processOwnerCommand.ts exactly.
const COMMANDS: {
  result:  string;
  variant: BadgeVariant;
  keywords: string[];
  description: string;
}[] = [
  {
    result:  "Won 🎉",
    variant: "active",
    keywords: ["won", "win", "converted", "sale", "deal", "closed"],
    description: "Marks the lead as CONVERTED — you closed the deal.",
  },
  {
    result:  "Lost",
    variant: "halted",
    keywords: ["lost", "lose", "junk", "spam", "fake", "not interested", "reject", "disqualify"],
    description: "Marks the lead as DISQUALIFIED — a dud or spam.",
  },
  {
    result:  "Called",
    variant: "valid",
    keywords: ["called", "call done", "spoke", "contacted", "follow up done"],
    description: "Marks the lead as QUALIFIED — you spoke and confirmed real interest.",
  },
  {
    result:  "Snooze",
    variant: "pending-pay",
    keywords: ["skip", "snooze", "later", "not now", "remind"],
    description: "No status change — you get a 'noted' acknowledgement.",
  },
  {
    result:  "Cancel 📅",
    variant: "blocked",
    keywords: ["cancel", "reschedule", "postpone", "can't make", "nahi ho payega"],
    description: "Calls off a booked appointment — and tells the lead, so no promise is silently broken.",
  },
  {
    result:  "AI back on 🤖",
    variant: "new",
    keywords: ["ai on", "ai chalu", "resume", "ai continue", "let ai continue"],
    description: "Hands a lead you were handling yourself back to the AI. Reply to the \"AI paused\" message to pick that lead; otherwise it's your most recently paused one. If the customer is waiting, the AI answers them straight away.",
  },
];

export default async function WhatsAppCommandsPage() {
  const { orgId } = await requireOrg();

  // THIS org's owner number, not the deployment-wide env var. Reading the global
  // showed every tenant the same answer: an org that had configured its number was
  // told it had not, and the page then explained why commands would not work when
  // in fact they would. The env default is dev-only anyway — resolveWaTransport
  // refuses it in production — so it can never be the truth for a real customer.
  const [org, wa] = await Promise.all([
    db.organization.findUnique({ where: { id: orgId }, select: { config: true } }),
    db.whatsAppAccount.findUnique({ where: { orgId }, select: { displayPhoneNumber: true, providerConfig: true } }),
  ]);
  const ownerSet = Boolean(resolveOwnerWhatsappNumber(org?.config ?? null, ownerWhatsappEnvDefault()));
  // Commands are sent FROM the owner's phone TO the business number. When the two
  // are the same number there is nothing to send to, so commands cannot work.
  const sameAsBusiness = ownerNumberIsBusinessNumber(org?.config ?? null, ownerWhatsappEnvDefault(), wa);
  const commandsLive   = ownerSet && !sameAsBusiness;

  return (
    <div className="space-y-5">
      <PageHeader
        title="WhatsApp commands"
        subtitle="Manage leads by replying to the alert WhatsApp — no dashboard needed."
      />

      {/* Owner number status */}
      <div
        className={`flex items-center gap-2 px-4 py-3 rounded-xl text-sm ${
          commandsLive
            ? "bg-green-50 border border-green-200 text-green-700"
            : "bg-amber-50 border border-amber-200 text-amber-800"
        }`}
      >
        {commandsLive ? (
          <>✓ Owner WhatsApp number is configured. Commands are live.</>
        ) : sameAsBusiness ? (
          <>⚠ Your owner number is the same as your business WhatsApp number, so commands can&apos;t reach us. Mark leads won or lost from the <strong>Leads</strong> page, or set your personal number in <strong>Settings → Organisation</strong>.</>
        ) : (
          <>⚠ No owner WhatsApp number set. Add it in <strong>Settings → Organisation</strong> to enable commands.</>
        )}
      </div>

      {/* How it works */}
      <Card className="space-y-2">
        <p className="text-sm font-semibold text-ink">How it works</p>
        <p className="text-sm text-gray-500 leading-relaxed">
          When a hot lead arrives, Velolead messages you on WhatsApp. Just{" "}
          <strong className="text-ink">reply to that message</strong> with a command word and
          Velolead updates the lead — or forwards your message straight to the customer.
          Commands are case-insensitive and forgiving.
        </p>
      </Card>

      {/* Status commands */}
      <div>
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">
          Status commands
        </p>
        <div className="space-y-3">
          {COMMANDS.map((cmd) => (
            <Card key={cmd.result} className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-ink">{cmd.description}</p>
                <Badge variant={cmd.variant}>{cmd.result}</Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {cmd.keywords.map((kw) => (
                  <code
                    key={kw}
                    className="px-2 py-0.5 bg-gray-100 rounded-md text-xs font-mono text-gray-700"
                  >
                    {kw}
                  </code>
                ))}
              </div>
            </Card>
          ))}
        </div>
      </div>

      {/* Relay */}
      <div>
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">
          Relay — message the lead
        </p>
        <Card className="space-y-3">
          <p className="text-sm text-gray-500 leading-relaxed">
            Any reply that <strong className="text-ink">isn&apos;t</strong> a status command is
            forwarded straight to the lead via WhatsApp and saved to their conversation.
          </p>
          <div className="rounded-lg bg-canvas border border-border p-3 space-y-2">
            <div className="flex justify-end">
              <div className="max-w-[80%] bg-brand text-white rounded-2xl rounded-br-sm px-3.5 py-2 text-sm">
                Can you visit the site on Sunday at 11am?
              </div>
            </div>
            <p className="text-xs text-gray-400 text-center">
              → delivered to the lead · you get <span className="font-mono">✓ Sent to Arjun.</span>
            </p>
          </div>
          <p className="text-xs text-gray-400">
            Relay works within 24 hours of the lead&apos;s last reply (WhatsApp policy). After that,
            open the lead in the dashboard to message them.
          </p>
        </Card>
      </div>

      {/* Quick reference */}
      <Card className="space-y-2">
        <p className="text-sm font-semibold text-ink">Quick reference</p>
        <ul className="space-y-1.5 text-sm text-gray-600">
          <li><code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">won</code> → deal closed 🎉</li>
          <li><code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">lost</code> → disqualify the lead</li>
          <li><code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">called</code> → mark as qualified</li>
          <li><code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">snooze</code> → remind me later</li>
          <li><code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">cancel</code> → call off a booked appointment 📅</li>
          <li><span className="text-gray-400">anything else</span> → sent to the lead</li>
        </ul>
      </Card>
    </div>
  );
}
