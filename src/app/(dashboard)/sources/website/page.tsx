import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { env } from "@/lib/env";
import { PageHeader, Card, CopyField } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function WebsiteSourcePage() {
  const { org } = await requireOrg();

  const base       = env.NEXT_PUBLIC_APP_URL;
  const key        = org.ingestKey;

  // The two pieces of the embed
  const scriptTag  = `<script src="${base}/api/widget/${key}"></script>`;
  const divTag     = `<div data-velolead-form></div>`;
  const webhookUrl = `${base}/api/webhooks/inbound/${key}`;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Link
          href="/sources"
          className="text-sm text-gray-500 hover:text-ink transition-colors"
        >
          ← Sources
        </Link>
      </div>

      <PageHeader
        title="Website Form"
        subtitle="Put a contact form on your website — every enquiry lands here and gets answered in 60 seconds."
      />

      {/* What is this / who is it for */}
      <Card className="bg-blue-50 border-blue-200 space-y-2">
        <p className="text-sm font-semibold text-ink">What is this?</p>
        <p className="text-sm text-blue-800">
          If your business has a website, this adds a contact form to it. Every enquiry comes straight into
          Velolead and gets a reply within 60 seconds — just like a Facebook lead.
        </p>
        <p className="text-sm text-blue-800">
          No website yet? You can skip this and use Facebook, IndiaMART, or add leads by hand instead.
        </p>
      </Card>

      {/* Quick-start */}
      <Card className="space-y-5">
        <div>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">
            Add the form to your website
          </p>
          <p className="text-xs text-gray-500 mb-3">
            Copy the two snippets below into your website. Using Wix, WordPress, Shopify, or similar? Paste
            them in the &ldquo;custom HTML / embed code&rdquo; box. Not sure how? Email{" "}
            <a href="mailto:support@velolead.in" className="font-semibold underline">support@velolead.in</a>{" "}
            and we&apos;ll set it up for you.
          </p>

          <ol className="space-y-5">
            {/* Step 1 */}
            <li className="space-y-2">
              <div className="flex items-start gap-2">
                <span className="shrink-0 w-5 h-5 rounded-full bg-brand text-white text-xs font-bold flex items-center justify-center mt-0.5">1</span>
                <div>
                  <p className="text-sm font-semibold text-ink">
                    Place the form container where you want the form to appear
                  </p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    In your page body — inside a section, sidebar, or modal.
                  </p>
                </div>
              </div>
              <CopyField value={divTag} display={divTag} />
            </li>

            {/* Step 2 */}
            <li className="space-y-2">
              <div className="flex items-start gap-2">
                <span className="shrink-0 w-5 h-5 rounded-full bg-brand text-white text-xs font-bold flex items-center justify-center mt-0.5">2</span>
                <div>
                  <p className="text-sm font-semibold text-ink">
                    Add the script tag just before <code className="text-xs">&lt;/body&gt;</code>
                  </p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    One tag per page — it finds all <code className="text-xs">data-velolead-form</code> divs automatically.
                  </p>
                </div>
              </div>
              <CopyField value={scriptTag} display={scriptTag} />
            </li>
          </ol>
        </div>

        {/* What happens */}
        <div className="pt-3 border-t border-border">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">
            What happens
          </p>
          <ul className="space-y-1.5">
            {[
              "The form collects name, phone, email, and the enquiry",
              "Every enquiry is sent securely into Velolead",
              "Each lead gets the same 60-second AI reply as a Facebook lead",
              "The visitor sees a thank-you message — the page doesn't reload",
            ].map((item, i) => (
              <li key={i} className="flex items-start gap-2 text-xs text-gray-500">
                <span className="text-brand font-bold shrink-0 mt-0.5">✓</span>
                {item}
              </li>
            ))}
          </ul>
        </div>
      </Card>

      {/* Advanced — for developers only */}
      <Card className="space-y-3">
        <div>
          <p className="text-sm font-semibold text-ink">Advanced — for developers only</p>
          <p className="text-xs text-gray-500 mt-1">
            Most businesses can ignore this. If someone technical helps you, they can use this link to
            send leads in from another system or tool. Otherwise, just skip it.
          </p>
        </div>
        <CopyField value={webhookUrl} mono />
        <p className="text-xs text-gray-400">
          For your technical contact: send the lead&apos;s name, phone, email, and message to this link.
        </p>
      </Card>

      {/* Rotate key warning */}
      <Card className="bg-amber-50 border-amber-200 space-y-1">
        <p className="text-xs font-semibold text-amber-800">
          ⚠ Keep your ingest key secret
        </p>
        <p className="text-xs text-amber-700">
          This key authenticates all inbound webhooks. If it&apos;s compromised, rotate it in{" "}
          <Link href="/settings/org" className="font-semibold underline">Settings → Organisation</Link>.
          The embed script and webhook URL will need updating.
        </p>
      </Card>
    </div>
  );
}
