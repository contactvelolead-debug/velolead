import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { updateOrgSettings } from "./actions";
import { RotateKeyButton } from "./RotateKeyButton";
import { env } from "@/lib/env";
import { Card, PageHeader, FormField, Input, Textarea, Toggle, Button, CopyField } from "@/components/ui";

export const dynamic = "force-dynamic";

const LANGUAGE_OPTIONS = [
  { value: "HINGLISH", desc: "Casual Roman-script Hindi + English (default for India)" },
  { value: "HI",       desc: "Hindi — Devanagari script"                               },
  { value: "EN",       desc: "English — formal"                                        },
] as const;

export default async function OrgSettingsPage({
  searchParams,
}: {
  searchParams?: { saved?: string; error?: string };
}) {
  const { orgId } = await requireOrg();

  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { name: true, language: true, ingestKey: true, config: true },
  });
  if (!org) return null;

  const cfg =
    org.config && typeof org.config === "object" && !Array.isArray(org.config)
      ? (org.config as Record<string, unknown>)
      : {};
  const ownerWhatsappValue = typeof cfg.ownerWhatsappNumber === "string" ? cfg.ownerWhatsappNumber : "";

  const business =
    cfg.business && typeof cfg.business === "object" && !Array.isArray(cfg.business)
      ? (cfg.business as Record<string, unknown>)
      : {};
  const businessDescription = typeof business.description === "string" ? business.description : "";
  const qualifyingTopicsValue = Array.isArray(business.qualifyingTopics)
    ? (business.qualifyingTopics as unknown[]).filter((t) => typeof t === "string").join("\n")
    : "";
  const categoryValue = typeof business.category === "string" ? business.category : "";
  const policiesValue = typeof business.policies === "string" ? business.policies : "";
  const faqsValue = Array.isArray(business.faqs)
    ? (business.faqs as unknown[])
        .filter((f): f is { q: string; a: string } =>
          !!f && typeof (f as { q?: unknown }).q === "string" && typeof (f as { a?: unknown }).a === "string")
        .map((f) => `${f.q} | ${f.a}`)
        .join("\n")
    : "";
  // priceDisclosure defaults ON; only false when the owner explicitly turned it off.
  const priceDisclosureOn = business.priceDisclosure !== false;

  const justSaved   = searchParams?.saved === "1";
  const saveFailed  = searchParams?.error === "invalid";
  const webhookUrl  = `${env.NEXT_PUBLIC_APP_URL}/api/webhooks/inbound/${org.ingestKey}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Organisation"
        subtitle="What your business does, the language the AI replies in, and where hot leads reach you."
      />

      {justSaved && (
        <div className="flex items-center gap-2 px-4 py-3 bg-green-50 border border-green-200 rounded-xl text-sm font-semibold text-green-700">
          ✓ Settings saved.
        </div>
      )}

      {searchParams?.error === "owner_is_business" && (
        <div className="px-4 py-3 bg-red-50 border border-red-200 rounded-xl space-y-1">
          <p className="text-sm font-semibold text-red-800">
            That is the same number your leads are messaged from.
          </p>
          <p className="text-xs text-red-700 leading-relaxed">
            WhatsApp will not deliver a message from a number to itself, so you would never
            receive a hot-lead alert and could not reply &ldquo;won&rdquo; or &ldquo;lost&rdquo;.
            Use a different phone here — your personal WhatsApp — and leave the business number
            on Gupshup.
          </p>
        </div>
      )}

      {saveFailed && (
        <div className="px-4 py-2.5 bg-red-50 border border-red-200 rounded-xl text-sm font-semibold text-red-800">
          Couldn&rsquo;t save — one of the fields wasn&rsquo;t valid. Check the phone number and try again.
        </div>
      )}

      {/* ── Name + language ──────────────────────────────────────────────── */}
      <form action={updateOrgSettings}>
        <Card className="space-y-5">
          <FormField label="Organisation name" htmlFor="org-name" required>
            <Input
              id="org-name"
              name="name"
              defaultValue={org.name}
              required
              maxLength={100}
            />
          </FormField>

          <fieldset className="space-y-2.5">
            <legend className="text-sm font-semibold text-ink mb-1">
              Auto-response language
            </legend>
            <p className="text-xs text-gray-400 mb-2">
              The language Velolead uses when automatically messaging leads.
            </p>
            {LANGUAGE_OPTIONS.map(({ value, desc }) => (
              <label
                key={value}
                className="flex items-start gap-3 p-3 border border-border rounded-lg cursor-pointer hover:bg-canvas has-[:checked]:border-brand has-[:checked]:bg-brand/5 transition-colors"
              >
                <input
                  type="radio"
                  name="language"
                  value={value}
                  defaultChecked={org.language === value}
                  className="mt-0.5 w-4 h-4 accent-brand shrink-0"
                />
                <span className="text-sm">
                  <strong className="text-ink">{value}</strong>
                  <span className="text-gray-500"> — {desc}</span>
                </span>
              </label>
            ))}
          </fieldset>

          {/* ── Business profile — makes the AI work for ANY business ─────── */}
          <FormField
            label="What does your business do?"
            htmlFor="business-description"
            hint="One line about what you sell or offer. The AI uses this to greet leads and ask the right questions. Examples: 'rooftop solar for homes', 'IELTS coaching classes', 'B2B accounting software', 'dental clinic'. Leave blank for a generic enquiry flow."
          >
            <Textarea
              id="business-description"
              name="businessDescription"
              defaultValue={businessDescription}
              placeholder="e.g. We sell and install rooftop solar systems for homes and small businesses."
              rows={2}
              maxLength={400}
            />
          </FormField>

          <FormField
            label="What should the AI ask new leads?"
            htmlFor="qualifying-topics"
            hint="Up to 6 things to find out from each lead — one per line. Leave blank to use sensible defaults (what they need, budget/timeline, how to reach them)."
          >
            <Textarea
              id="qualifying-topics"
              name="qualifyingTopics"
              defaultValue={qualifyingTopicsValue}
              placeholder={"which product or service they need\ntheir budget or timeline\ntheir city / preferred contact"}
              rows={3}
              maxLength={1200}
            />
          </FormField>

          {/* ── Business knowledge — feeds the AI's answers (Offerings live on their own tab) ── */}
          <FormField
            label="Business category"
            htmlFor="business-category"
            hint="One or two words for your industry — e.g. 'real estate', 'solar', 'coaching', 'dental'. Optional."
          >
            <Input
              id="business-category"
              name="category"
              defaultValue={categoryValue}
              placeholder="e.g. real estate"
              maxLength={80}
            />
          </FormField>

          <FormField
            label="FAQs the AI can answer"
            htmlFor="business-faqs"
            hint="One per line as “Question | Answer”. The AI answers leads from these. Example: Do you offer EMI? | Yes, 6–24 month EMI is available."
          >
            <Textarea
              id="business-faqs"
              name="faqs"
              defaultValue={faqsValue}
              placeholder={"Do you offer home delivery? | Yes, free within city limits.\nWhat are your timings? | Mon–Sat, 10am–7pm."}
              rows={4}
              maxLength={4000}
            />
          </FormField>

          <FormField
            label="Policies / important info"
            htmlFor="business-policies"
            hint="Free text the AI should know — refunds, warranty, terms, timings. Optional."
          >
            <Textarea
              id="business-policies"
              name="policies"
              defaultValue={policiesValue}
              placeholder="e.g. 7-day return policy. 1-year warranty on all products. Site visits by appointment only."
              rows={3}
              maxLength={2000}
            />
          </FormField>

          <div className="rounded-lg border border-border p-3">
            <Toggle
              name="priceDisclosure"
              defaultChecked={priceDisclosureOn}
              label="Allow the AI to tell leads prices you've entered"
              hint="When off, the AI never quotes prices and instead offers a callback. Only the prices you typed on the Offerings tab are ever used — the AI never invents a price."
            />
          </div>

          <FormField
            label="Owner WhatsApp number"
            htmlFor="owner-whatsapp"
            hint="Hot leads for this organisation are pushed to this WhatsApp number. Include the country code (e.g. 91 for India). Leave blank to use the system default."
          >
            <Input
              id="owner-whatsapp"
              name="ownerWhatsappNumber"
              type="tel"
              defaultValue={ownerWhatsappValue}
              placeholder="919876543210"
              maxLength={20}
              inputMode="tel"
            />
          </FormField>

          <Button type="submit" variant="primary">Save settings</Button>
        </Card>
      </form>

      {/* ── Ingest key ───────────────────────────────────────────────────── */}
      <Card className="space-y-4">
        <div>
          <p className="text-sm font-semibold text-ink">Webhook ingest key</p>
          <p className="text-xs text-gray-500 mt-1">
            Authenticates inbound webhooks (website forms, custom integrations).
          </p>
        </div>

        <RotateKeyButton currentKey={org.ingestKey} />

        <div>
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">
            Full webhook URL
          </p>
          <CopyField value={webhookUrl} mono />
        </div>
      </Card>
    </div>
  );
}
