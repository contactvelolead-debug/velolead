import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { env } from "@/lib/env";
import { PageHeader, Card, Button, Badge, CopyField } from "@/components/ui";
import { enableEmailInbox } from "./actions";

export const dynamic = "force-dynamic";

export default async function EmailInboxPage() {
  const { orgId, org } = await requireOrg();

  const source = await db.leadSource.findFirst({
    where:  { orgId, type: "EMAIL_INBOX" },
    select: { isActive: true },
  });
  const isActive = source?.isActive ?? false;

  const address = `leads-${org.ingestKey}@${env.INBOUND_EMAIL_DOMAIN}`;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Link href="/sources" className="text-sm text-gray-500 hover:text-ink transition-colors">
          ← Sources
        </Link>
      </div>

      <PageHeader
        title="Email-to-Lead"
        subtitle="Forward your portal lead emails to Velolead — every lead gets answered in 60 seconds."
      />

      {/* Status + activate */}
      <Card className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <p className="font-semibold text-sm text-ink">Email-to-Lead</p>
            <Badge variant={isActive ? "active" : "cancelled"}>
              {isActive ? "Active" : "Not active"}
            </Badge>
          </div>
          <p className="text-xs text-gray-400">
            {isActive
              ? "Leads forwarded to your Velolead email are being captured automatically."
              : "Activate to start capturing leads from forwarded emails."}
          </p>
        </div>
        {!isActive && (
          <form action={enableEmailInbox}>
            <Button type="submit" variant="primary">Activate</Button>
          </form>
        )}
      </Card>

      {/* What is this? */}
      <Card className="space-y-2">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
          What is this?
        </p>
        <p className="text-sm text-gray-500">
          Your portals (99acres, MagicBricks, JustDial, etc.) email you every new lead.
          Set those emails to auto-forward to your Velolead address below, and each lead
          lands here automatically — answered in 60 seconds. No technical setup.
        </p>
      </Card>

      {/* The address + steps */}
      <Card className="space-y-4">
        <div>
          <p className="text-sm font-semibold text-ink">Your Velolead email</p>
          <p className="text-xs text-gray-500 mt-1">
            This address is unique to your business — anything sent to it becomes a lead.
          </p>
        </div>

        <CopyField value={address} />

        <ol className="space-y-2">
          {[
            "Copy your Velolead email.",
            "In your portal (or your email's auto-forward settings), forward new-lead emails to it.",
            "Done — leads arrive on their own.",
          ].map((step, i) => (
            <li key={i} className="flex items-start gap-2 text-xs text-gray-500">
              <span className="text-brand font-bold shrink-0 mt-0.5">{i + 1}.</span>
              {step}
            </li>
          ))}
        </ol>

        <p className="text-xs text-gray-400">
          Works with any platform that emails you leads.
        </p>
      </Card>
    </div>
  );
}
