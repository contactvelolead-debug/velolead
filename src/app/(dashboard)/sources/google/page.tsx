import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { env } from "@/lib/env";
import { PageHeader, Card, Button, Badge, CopyField } from "@/components/ui";
import { enableGoogleAds, regenerateGoogleKey } from "./actions";

export const dynamic = "force-dynamic";

/** Mask all but the last 4 chars of a string for display */
function maskKey(key: string): string {
  if (key.length <= 4) return "••••";
  return "•".repeat(Math.min(key.length - 4, 12)) + key.slice(-4);
}

export default async function GoogleAdsPage() {
  const { orgId, org } = await requireOrg();

  const source = await db.leadSource.findFirst({
    where:  { orgId, type: "GOOGLE_ADS" },
    select: { isActive: true, config: true },
  });
  const googleKey = (source?.config as { googleKey?: string } | null)?.googleKey ?? null;
  const isActive  = (source?.isActive ?? false) && Boolean(googleKey);

  const webhookUrl = `${env.NEXT_PUBLIC_APP_URL}/api/webhooks/google/${org.ingestKey}`;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Link href="/sources" className="text-sm text-gray-500 hover:text-ink transition-colors">
          ← Sources
        </Link>
      </div>

      <PageHeader
        title="Google Ads"
        subtitle="Lead-form submissions from Google Ads & YouTube land in Velolead the moment they happen."
      />

      {/* Status + activate */}
      <Card className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <p className="font-semibold text-sm text-ink">Google Ads lead forms</p>
            <Badge variant={isActive ? "active" : "cancelled"}>
              {isActive ? "Active" : "Not active"}
            </Badge>
          </div>
          <p className="text-xs text-gray-400">
            {isActive
              ? `Webhook key ending …${googleKey!.slice(-4)} — paste the URL and key below into Google Ads.`
              : "Activate to get your webhook link and key."}
          </p>
        </div>
        {!isActive && (
          <form action={enableGoogleAds}>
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
          Capture leads from your Google Ads &amp; YouTube lead forms automatically.
          Paste the link and key below into your Google Ads lead form&apos;s webhook
          settings — every lead then arrives here in 60 seconds.
        </p>
      </Card>

      {/* URL + key + steps — only once activated, so the key exists */}
      {isActive && (
        <Card className="space-y-4">
          <div>
            <p className="text-sm font-semibold text-ink">Paste these into Google Ads</p>
            <p className="text-xs text-gray-500 mt-1">
              Google Ads → your lead form asset → Lead delivery option → Webhook integration.
            </p>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Webhook URL</p>
            <CopyField value={webhookUrl} />
          </div>

          <div className="space-y-1">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Key</p>
            <CopyField value={googleKey!} display={maskKey(googleKey!)} />
          </div>

          <ol className="space-y-2">
            {[
              "In Google Ads, open your lead form and choose \"Webhook integration\" under Lead delivery option.",
              "Paste the Webhook URL and Key from above, then click \"Send test data\".",
              "Save — every new lead-form submission now arrives in Velolead on its own.",
            ].map((step, i) => (
              <li key={i} className="flex items-start gap-2 text-xs text-gray-500">
                <span className="text-brand font-bold shrink-0 mt-0.5">{i + 1}.</span>
                {step}
              </li>
            ))}
          </ol>

          <div className="pt-2 border-t border-border">
            <form action={regenerateGoogleKey} className="flex items-center gap-3">
              <Button type="submit" variant="secondary" size="sm">Regenerate key</Button>
              <p className="text-xs text-gray-400">
                The old key stops working immediately — update Google Ads after regenerating.
              </p>
            </form>
          </div>
        </Card>
      )}
    </div>
  );
}
