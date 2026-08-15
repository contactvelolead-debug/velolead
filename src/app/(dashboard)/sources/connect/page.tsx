import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { env } from "@/lib/env";
import { PageHeader, Card, CopyField } from "@/components/ui";

export const dynamic = "force-dynamic";

// ── In-app guide: connect any platform ───────────────────────────────────────
// PRIMARY path: the native connectors (Email-to-Lead for portals that email
// leads, Google Ads for lead forms) — zero setup, no third-party tools.
// The raw webhook + Zapier bridge is kept, but demoted to an "Advanced — for
// developers" section for the rare platform the native connectors can't reach.

const ZAPIER_STEPS = [
  {
    t: "Copy your lead-inbox link",
    d: "The link above is unique to your business. Anything sent to it lands in Velolead and gets the 60-second AI response automatically.",
  },
  {
    t: "Open Zapier (or Make / Pabbly)",
    d: "Create a new Zap. For the trigger, pick your platform.",
  },
  {
    t: "Add “Webhooks by Zapier → POST”",
    d: "Paste your link as the URL, and set Payload Type to JSON.",
  },
  {
    t: "Map the fields below, then turn the Zap on",
    d: "Match the lead’s details to the fields, and you’re done — new leads now flow in on their own.",
  },
];

const FIELDS = [
  { k: "phone",          req: "Send this (or email)", note: "Lead’s phone — needed for the WhatsApp reply." },
  { k: "email",          req: "Optional",             note: "Only include it if it’s a real email; otherwise leave it out." },
  { k: "name",           req: "Optional",             note: "Lead’s name." },
  { k: "message",        req: "Optional",             note: "The enquiry text — this is what the AI reads." },
  { k: "providerLeadId", req: "Recommended",          note: "A unique ID from the source — stops the same lead being added twice." },
];

export default async function ConnectSourcePage() {
  const { org } = await requireOrg();
  const webhookUrl = `${env.NEXT_PUBLIC_APP_URL}/api/webhooks/inbound/${org.ingestKey}`;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Link href="/sources" className="text-sm text-gray-500 hover:text-ink transition-colors">
          ← Sources
        </Link>
      </div>

      <PageHeader
        title="Connect other platforms"
        subtitle="Most platforms connect with no setup — pick the easy way below."
      />

      {/* PRIMARY: the native connectors */}
      <Card className="space-y-4">
        <div>
          <p className="text-sm font-semibold text-ink">The easy way (recommended)</p>
          <p className="text-xs text-gray-500 mt-1">
            No tools, no tech skills — these two cover almost every platform.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Link
            href="/sources/email"
            className="flex items-start gap-3 p-4 bg-canvas border border-border rounded-xl hover:border-brand transition-colors"
          >
            <span className="text-2xl shrink-0" aria-hidden>📧</span>
            <div>
              <p className="font-semibold text-sm text-ink">Email-to-Lead</p>
              <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
                For 99acres, MagicBricks, JustDial &amp; any platform that emails you
                leads. Just auto-forward those emails — done.
              </p>
            </div>
          </Link>

          <Link
            href="/sources/google"
            className="flex items-start gap-3 p-4 bg-canvas border border-border rounded-xl hover:border-brand transition-colors"
          >
            <span className="text-2xl shrink-0" aria-hidden>🟢</span>
            <div>
              <p className="font-semibold text-sm text-ink">Google Ads</p>
              <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
                Google &amp; YouTube lead forms, delivered the moment someone submits.
                Paste one link and key into Google Ads.
              </p>
            </div>
          </Link>
        </div>
      </Card>

      {/* ADVANCED: raw webhook / Zapier bridge */}
      <div className="space-y-4 pt-2">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
          Advanced — for developers
        </p>
        <p className="text-xs text-gray-500">
          For platforms the connectors above can’t reach: anything that can POST
          JSON (directly, or via Zapier / Make / Pabbly) can deliver leads to your
          unique lead-inbox link.
        </p>

        {/* Your unique link */}
        <Card className="space-y-3">
          <div>
            <p className="text-sm font-semibold text-ink">Your lead-inbox link</p>
            <p className="text-xs text-gray-500 mt-1">
              Unique to your business. Any tool that can send a lead here gets the same 60-second AI response.
            </p>
          </div>
          <CopyField value={webhookUrl} mono />
        </Card>

        {/* Steps */}
        <Card className="space-y-4">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Bridge via Zapier (about 10 minutes)</p>
          <ol className="space-y-3">
            {ZAPIER_STEPS.map((s, i) => (
              <li key={i} className="flex gap-3">
                <span className="shrink-0 w-6 h-6 rounded-full bg-brand/10 text-brand text-xs font-bold flex items-center justify-center">
                  {i + 1}
                </span>
                <div>
                  <p className="text-sm font-semibold text-ink">{s.t}</p>
                  <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">{s.d}</p>
                </div>
              </li>
            ))}
          </ol>
        </Card>

        {/* Fields */}
        <Card className="space-y-3">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Fields to send (JSON)</p>
          <ul className="space-y-2.5">
            {FIELDS.map((f) => (
              <li key={f.k} className="flex flex-col sm:flex-row sm:items-baseline gap-0.5 sm:gap-3">
                <code className="text-xs font-mono text-brand shrink-0 sm:w-32">{f.k}</code>
                <span className="text-xs text-gray-500">
                  <span className="font-semibold text-ink">{f.req}.</span> {f.note}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        {/* Honest note */}
        <Card className="bg-blue-50 border-blue-200">
          <p className="text-sm text-blue-700">
            Leads sent to the lead-inbox link show as “Website / Other” in your dashboard.
            If your platform delivers leads by email, prefer Email-to-Lead above — it’s
            simpler and needs no third-party account.
          </p>
        </Card>
      </div>
    </div>
  );
}
