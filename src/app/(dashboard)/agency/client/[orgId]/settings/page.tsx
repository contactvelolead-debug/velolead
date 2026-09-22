/**
 * Agency → client settings.
 *
 * This page is what makes agency mode actually able to SEND. Before it existed
 * an agency could create a client business and watch its leads arrive, but had
 * no way to connect that client's WhatsApp number, so every lead failed at the
 * send step with `no_contactable_channel` — captured, visible, never messaged.
 *
 * Everything here writes to the CLIENT org, never the agency's own. Each action
 * is passed the client's id and re-verifies the agency→client parent link
 * server-side (requireManagedOrg), so the id in the markup is a convenience,
 * never the authorization.
 *
 * Access to the route itself is enforced one level up by the client layout's
 * requireAgencyAccess() — a single chokepoint for tenant isolation.
 */
import { requireAgencyAccess } from "@/auth/requireAgencyAccess";
import { getCurrentUser } from "@/auth/currentUser";
import { db } from "@/db/prisma";
import { inboundCallbackUrl as buildInboundCallbackUrl, isGupshupOnboardingConfigured } from "@/messaging/whatsapp/providers/gupshupOnboarding";
import { updateOrgSettings } from "@/app/(dashboard)/settings/org/actions";
import { WhatsAppConnect, type WaStatus } from "@/app/(dashboard)/settings/channels/WhatsAppConnect";
import { TestChannel } from "@/app/(dashboard)/settings/channels/TestChannel";
import { OfferingsEditor } from "@/app/(dashboard)/settings/offerings/OfferingsEditor";
import { NudgeForm } from "@/app/(dashboard)/settings/nudges/NudgeForm";
import { BookingForm } from "@/app/(dashboard)/settings/booking/BookingForm";
import { resolveNudgeConfig } from "@/core/org/nudgeConfig";
import { resolveBookingConfig, bookingIntentEnabled } from "@/core/org/bookingConfig";
import { Card, PageHeader, FormField, Input, Textarea, Toggle, Button, CopyField } from "@/components/ui";
import { env } from "@/lib/env";
import { RotateKeyButton } from "@/app/(dashboard)/settings/org/RotateKeyButton";

export const dynamic = "force-dynamic";

const LANGUAGE_OPTIONS = [
  { value: "HINGLISH", desc: "Casual Roman-script Hindi + English (default for India)" },
  { value: "HI",       desc: "Hindi — Devanagari script"                               },
  { value: "EN",       desc: "English — formal"                                        },
] as const;

export default async function ClientSettingsPage({
  params,
  searchParams,
}: {
  params:        { orgId: string };
  searchParams?: { saved?: string };
}) {
  // Re-assert access here too: the layout guards the route, this guards the data.
  const { clientOrg } = await requireAgencyAccess(params.orgId);
  const session = await getCurrentUser();
  const isAdmin = session?.user.role === "ADMIN";

  const [org, account, offerings] = await Promise.all([
    db.organization.findUnique({
      where:  { id: clientOrg.id },
      select: { name: true, language: true, ingestKey: true, config: true },
    }),
    // NEVER select accessTokenEnc — only non-secret fields reach the client.
    db.whatsAppAccount.findUnique({
      where:  { orgId: clientOrg.id },
      select: {
        phoneNumberId: true, displayPhoneNumber: true, wabaId: true, mode: true,
        templateLanguage: true, templates: true, status: true, connectedAt: true,
        provider: true, providerConfig: true,
      },
    }),
    // The client's catalog — org-scoped, same ordering the owner's own tab uses.
    db.offering.findMany({
      where:   { orgId: clientOrg.id },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select:  { id: true, name: true, kind: true, description: true, priceText: true, options: true, active: true },
    }),
  ]);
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
  // The rest of the AI's grounding. Reachable ONLY here: a CLIENT org is created
  // without a user (see /api/agency/clients), so the client business can never log
  // in and fill these itself. Without them the client's AI runs on a one-line
  // description and the anti-hallucination catalog is empty.
  const categoryValue = typeof business.category === "string" ? business.category : "";
  const policiesValue = typeof business.policies === "string" ? business.policies : "";
  const faqsValue = Array.isArray(business.faqs)
    ? (business.faqs as unknown[])
        .filter((f): f is { q: string; a: string } =>
          !!f && typeof (f as { q?: unknown }).q === "string" && typeof (f as { a?: unknown }).a === "string")
        .map((f) => `${f.q} | ${f.a}`)
        .join("\n")
    : "";
  // priceDisclosure defaults ON; only false when explicitly turned off.
  const priceDisclosureOn = business.priceDisclosure !== false;

  const providerConfig =
    account?.providerConfig && typeof account.providerConfig === "object" && !Array.isArray(account.providerConfig)
      ? (account.providerConfig as Record<string, unknown>)
      : null;

  const connected: WaStatus | null = account
    ? {
        phoneNumberId:      account.phoneNumberId,
        displayPhoneNumber: account.displayPhoneNumber,
        wabaId:             account.wabaId,
        mode:               account.mode,
        templateLanguage:   account.templateLanguage,
        templates:          (account.templates as WaStatus["templates"]) ?? null,
        status:             account.status,
        connectedAt:        account.connectedAt.toISOString(),
        provider:           account.provider,
        templateStatus:
          account.provider === "gupshup" && typeof providerConfig?.templateStatus === "string"
            ? providerConfig.templateStatus
            : null,
        gupshupAppName:
          typeof providerConfig?.appName === "string" ? providerConfig.appName : null,
        gupshupSourceNumber:
          typeof providerConfig?.sourceNumber === "string" ? providerConfig.sourceNumber : null,
      }
    : null;

  // Same resolver nudgeOwner uses, so the form never shows a value the pipeline
  // would clamp to something else.
  const nudge = resolveNudgeConfig(org.config);
  const nudgeInitial = {
    enabled:         nudge.enabled,
    intervalMinutes: nudge.intervalMinutes,
    maxAttempts:     nudge.maxAttempts,
    quietStart:      nudge.quietHours.start,
    quietEnd:        nudge.quietHours.end,
  };

  const booking = resolveBookingConfig(org.config);
  const bookingInitial = {
    enabled:          bookingIntentEnabled(org.config),
    availability:     booking.availability,
    slotMinutes:      booking.slotMinutes,
    durationMins:     booking.durationMins,
    maxPerSlot:       booking.maxPerSlot,
    maxPerDay:        booking.maxPerDay,
    minNoticeMinutes: booking.minNoticeMinutes,
    horizonDays:      booking.horizonDays,
    holdMinutes:      booking.holdMinutes,
    offerCount:       booking.offerCount,
  };

  const webhookUrl = `${env.NEXT_PUBLIC_APP_URL}/api/webhooks/inbound/${org.ingestKey}`;
  // The CLIENT's own Gupshup callback URL. Without passing this through, the
  // finish-setup checklist on an agency-managed client has nothing to copy and
  // the agency silently skips the one step whose absence loses every reply.
  // Built by the one shared helper so the signed token can never be left off.
  const clientCallbackUrl = buildInboundCallbackUrl(org.ingestKey);
  const justSaved  = searchParams?.saved === "1";

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${clientOrg.name} — settings`}
        subtitle="Configure this client's WhatsApp number, alerts, and AI profile."
      />

      {justSaved && (
        <div className="px-4 py-3 bg-green-50 border border-green-200 rounded-xl text-sm font-semibold text-green-700">
          ✓ Saved.
        </div>
      )}

      {/* Until a number is connected, nothing can be sent for this client. */}
      {!connected && (
        <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1">
          <p className="text-sm font-semibold text-amber-800">⚠ No WhatsApp number connected</p>
          <p className="text-xs text-amber-700 leading-relaxed">
            Leads for this client are being captured, but nothing can be sent to them until a
            WhatsApp number is connected below.
          </p>
        </div>
      )}

      {/* ── This client's WhatsApp number ─────────────────────────────────── */}
      <WhatsAppConnect
        connected={connected}
        isAdmin={isAdmin}
        gupshupAvailable={isGupshupOnboardingConfigured()}
        targetOrgId={clientOrg.id}
        inboundCallbackUrl={clientCallbackUrl}
      />

      {/* ── Alerts + AI profile for this client ───────────────────────────── */}
      <form action={updateOrgSettings}>
        {/* Server re-verifies this against the agency→client link; it is a
            routing hint, never the authorization. */}
        <input type="hidden" name="targetOrgId" value={clientOrg.id} />
        {/* The action's schema requires name + language, so carry them through
            unchanged rather than silently resetting this client's values. */}
        <input type="hidden" name="name" value={org.name} />

        <Card className="space-y-4">
          <FormField
            label="Owner WhatsApp number"
            htmlFor="ownerWhatsappNumber"
            hint="Where this client's hot-lead alerts go. Country code without + — e.g. 919876543210. Leave blank and alerts fall back to email."
          >
            <Input
              id="ownerWhatsappNumber"
              name="ownerWhatsappNumber"
              defaultValue={ownerWhatsappValue}
              placeholder="919876543210"
              inputMode="numeric"
              maxLength={20}
            />
          </FormField>

          <FormField label="Reply language" htmlFor="language" hint="Language the AI uses when messaging this client's leads.">
            <select
              id="language"
              name="language"
              defaultValue={org.language}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-border text-sm bg-white text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
            >
              {LANGUAGE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.value} — {o.desc}</option>
              ))}
            </select>
          </FormField>

          <FormField
            label="What this business does"
            htmlFor="businessDescription"
            hint="One or two lines. Drives how the AI qualifies leads — a clinic and a builder need different questions."
          >
            <Textarea
              id="businessDescription"
              name="businessDescription"
              defaultValue={businessDescription}
              rows={3}
              maxLength={400}
              placeholder="We sell modular kitchens in Pune, ₹1.5L–6L, install in 3 weeks."
            />
          </FormField>

          <FormField
            label="Qualifying topics"
            htmlFor="qualifyingTopics"
            hint="One per line, up to 6. What the AI should find out before marking a lead hot."
          >
            <Textarea
              id="qualifyingTopics"
              name="qualifyingTopics"
              defaultValue={qualifyingTopicsValue}
              rows={4}
              maxLength={1200}
              placeholder={"Budget range\nTimeline to buy\nCity / locality"}
            />
          </FormField>

          <FormField
            label="Business category"
            htmlFor="category"
            hint="One or two words for the client's industry — e.g. 'real estate', 'dental', 'solar'. Optional."
          >
            <Input
              id="category"
              name="category"
              defaultValue={categoryValue}
              placeholder="e.g. dental"
              maxLength={80}
            />
          </FormField>

          <FormField
            label="FAQs the AI can answer"
            htmlFor="faqs"
            hint="One per line as “Question | Answer”. This is what makes the AI sound like it actually works there — without it, it can only ask questions, never answer them."
          >
            <Textarea
              id="faqs"
              name="faqs"
              defaultValue={faqsValue}
              rows={4}
              maxLength={4000}
              placeholder={"Do you offer EMI? | Yes, 6–24 month EMI is available.\nWhat are your timings? | Mon–Sat, 10am–7pm."}
            />
          </FormField>

          <FormField
            label="Policies / important info"
            htmlFor="policies"
            hint="Refunds, warranty, terms, timings — anything the AI should know about this client. Optional."
          >
            <Textarea
              id="policies"
              name="policies"
              defaultValue={policiesValue}
              rows={3}
              maxLength={2000}
              placeholder="e.g. Site visits by appointment only. 1-year warranty on all installations."
            />
          </FormField>

          <Toggle
            name="priceDisclosure"
            defaultChecked={priceDisclosureOn}
            label="Allow the AI to tell leads prices you've entered"
            hint="Off means the AI shares what they offer but says a team member will confirm pricing. It never invents a price either way."
          />

          <Button type="submit" variant="primary">Save settings</Button>
        </Card>
      </form>

      {/* ── This client's catalog ─────────────────────────────────────────── */}
      <div className="space-y-2">
        <p className="font-semibold text-sm text-ink">What this client sells</p>
        <p className="text-xs text-gray-500 leading-relaxed">
          The AI answers leads using ONLY what you list here — it can never invent a
          product, option or price. Prices are free text and are repeated word for
          word, so write them exactly as the client quotes them.
        </p>
        <OfferingsEditor offerings={offerings} targetOrgId={clientOrg.id} />
      </div>

      {/* ── Hot-lead reminder cadence for this client ─────────────────────── */}
      <div className="space-y-2">
        <p className="font-semibold text-sm text-ink">Hot-lead reminders</p>
        <p className="text-xs text-gray-500">
          How often this client&apos;s owner is re-pinged until they act on a hot lead.
          Saved against the client business, not your agency.
        </p>
        <NudgeForm initial={nudgeInitial} targetOrgId={clientOrg.id} />
      </div>

      {/* ── Appointment booking for this client ───────────────────────────── */}
      <div className="space-y-2">
        <p className="font-semibold text-sm text-ink">Booking</p>
        <p className="text-xs text-gray-500">
          Times this client&apos;s AI may offer a ready lead. Saved against the client
          business — confirm the windows with them before turning this on.
        </p>
        <BookingForm initial={bookingInitial} targetOrgId={clientOrg.id} />
      </div>

      {/* ── Test + intake endpoint ────────────────────────────────────────── */}
      <Card className="space-y-3">
        <p className="font-semibold text-sm text-ink">Send a test message</p>
        <p className="text-xs text-gray-500">
          Sends from this client&apos;s connected number — the fastest way to prove the setup works.
        </p>
        <TestChannel
          channelKey="whatsapp"
          placeholder="919876543210"
          disabled={!connected}
          targetOrgId={clientOrg.id}
          disabledHint="Connect this client's WhatsApp number above first — the test sends from their number."
        />
      </Card>

      <Card className="space-y-2">
        <p className="font-semibold text-sm text-ink">This client&apos;s lead intake URL</p>
        <p className="text-xs text-gray-500">
          Point their website form or Zapier here. Leads land in this client&apos;s dashboard only.
        </p>
        <CopyField value={webhookUrl} />
      </Card>

      {/* Rotation has to live HERE. A client org has no users of its own, so
          nobody can ever sign in as it — the agency is the only party who can
          rotate this key, and it is the credential on the client's Gupshup
          webhook URL. Without this the key could never be changed at all, and a
          leaked one stayed leaked for the life of the account. */}
      {isAdmin && (
        <Card className="space-y-2">
          <p className="font-semibold text-sm text-ink">This client&apos;s ingest key</p>
          <p className="text-xs text-gray-500">
            It authenticates the URLs above. Rotate it if it has been shared by mistake —
            then re-paste the new URLs into their website form and their Gupshup webhook,
            because the old ones stop working immediately.
          </p>
          <RotateKeyButton currentKey={org.ingestKey} targetOrgId={clientOrg.id} />
        </Card>
      )}
    </div>
  );
}
