import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { env } from "@/lib/env";
import { inboundCallbackUrl as buildInboundCallbackUrl, isGupshupOnboardingConfigured } from "@/messaging/whatsapp/providers/gupshupOnboarding";
import { PageHeader, Card, Badge, FormField, Input } from "@/components/ui";
import { TestChannel } from "./TestChannel";
import { WhatsAppConnect, type WaStatus } from "./WhatsAppConnect";
import type { BadgeVariant } from "@/components/ui";

export const dynamic = "force-dynamic";

// ── status helper ───────────────────────────────────────────────────────────
// Channels are configured via environment variables (server-side secrets), so
// these fields are read-only — they reflect the live runtime configuration.

function statusBadge(configured: boolean): { label: string; variant: BadgeVariant } {
  return configured
    ? { label: "Configured", variant: "active" }
    : { label: "Not configured", variant: "unknown" };
}

export default async function ChannelsPage() {
  const { orgId, user } = await requireOrg();

  // The per-org Gupshup callback URL. Shown so the owner can COPY it instead of
  // assembling it — and so we never have to hand out a shared secret, which
  // could be replayed against another tenant.
  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { ingestKey: true },
  });
  // Built by the one shared helper so the signed token can never be left off.
  const inboundCallbackUrl = org ? buildInboundCallbackUrl(org.ingestKey) : "";

  // Per-org WhatsApp account (org-scoped). NEVER select the encrypted token — only
  // non-secret fields are sent to the client for status display.
  const account = await db.whatsAppAccount.findUnique({
    where:  { orgId },
    select: {
      phoneNumberId:      true,
      displayPhoneNumber: true,
      wabaId:             true,
      mode:               true,
      templateLanguage:   true,
      templates:          true,
      status:             true,
      connectedAt:        true,
      provider:           true,
      providerConfig:     true, // non-secret; only templateStatus is surfaced to the client
    },
  });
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
        // Only PARTNER-provisioned Gupshup orgs carry a templateStatus. A manually
        // connected Gupshup org deliberately has none (it manages its own approved
        // templates), so leave it null rather than implying "pending approval".
        templateStatus:
          account.provider === "gupshup" && typeof providerConfig?.templateStatus === "string"
            ? providerConfig.templateStatus
            : null,
        // Non-secret Gupshup identifiers, so editing prefills instead of blanking.
        gupshupAppName:
          typeof providerConfig?.appName === "string" ? providerConfig.appName : null,
        gupshupSourceNumber:
          typeof providerConfig?.sourceNumber === "string" ? providerConfig.sourceNumber : null,
      }
    : null;
  const isAdmin = user.role === "ADMIN";

  // Resolve configuration status from env (no secrets sent to client)
  const waConfigured    = Boolean(env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_ACCESS_TOKEN);
  const emailConfigured = Boolean(env.RESEND_API_KEY && env.RESEND_FROM_EMAIL);

  const wa    = statusBadge(waConfigured);
  const email = statusBadge(emailConfigured);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Channels"
        subtitle="Leads are reached via WhatsApp. Email below is for owner notifications only."
      />

      {/* ── Per-org WhatsApp connect (the org's OWN number) ──────────────── */}
      <WhatsAppConnect
        connected={connected}
        isAdmin={isAdmin}
        gupshupAvailable={isGupshupOnboardingConfigured()}
        inboundCallbackUrl={inboundCallbackUrl}
      />

      <div className="px-4 py-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-700 leading-relaxed">
        Email credentials below are managed via server environment variables.
        Non-secret identifiers are shown; secrets are masked. Use <strong>Send test</strong> to
        verify connectivity end-to-end.
      </div>

      {/* ── WhatsApp system default (dev/test fallback) ──────────────────── */}
      <Card className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xl" aria-hidden>💬</span>
            <div>
              <p className="font-semibold text-sm text-ink">WhatsApp — system default</p>
              <p className="text-xs text-gray-400">Used only when your organisation hasn’t connected its own number above.</p>
            </div>
          </div>
          <Badge variant={wa.variant}>{wa.label}</Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <ReadOnlyField label="Phone Number ID"     value={env.WHATSAPP_PHONE_NUMBER_ID} />
          <ReadOnlyField label="Owner WhatsApp #"     value={env.OWNER_WHATSAPP_NUMBER} />
          <ReadOnlyField label="Lead template"        value={env.WHATSAPP_LEAD_TEMPLATE_NAME} />
          <ReadOnlyField label="Owner alert template" value={env.WHATSAPP_OWNER_TEMPLATE_NAME} />
          <ReadOnlyField label="Template language"    value={env.WHATSAPP_TEMPLATE_LANGUAGE} />
          <ReadOnlyField label="Access token"         value={env.WHATSAPP_ACCESS_TOKEN} secret />
        </div>

        <div className="pt-1">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Test</p>
          <TestChannel channelKey="whatsapp" placeholder="919876543210" disabled={!waConfigured && !connected} />
        </div>
      </Card>

      {/* ── Email (Resend) — owner notifications only (NOT lead replies) ──── */}
      <Card className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xl" aria-hidden>✉️</span>
            <div>
              <p className="font-semibold text-sm text-ink">Email — Resend</p>
              <p className="text-xs text-gray-400">Owner notifications (hot-lead alerts, team invites) — leads are replied to via WhatsApp only.</p>
            </div>
          </div>
          <Badge variant={email.variant}>{email.label}</Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <ReadOnlyField label="From address" value={env.RESEND_FROM_EMAIL} />
          <ReadOnlyField label="API key"      value={env.RESEND_API_KEY} secret />
        </div>

        <div className="pt-1">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Test</p>
          <TestChannel channelKey="email" placeholder="you@example.com" disabled={!emailConfigured} inputType="email" />
        </div>
      </Card>
    </div>
  );
}

// ── read-only field — masks secrets, shows config status ──────────────────────

function ReadOnlyField({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const empty   = !value;
  const display = empty
    ? "— not set —"
    : secret
    ? "•".repeat(12) + value.slice(-4)
    : value;

  return (
    <FormField label={label}>
      <Input
        readOnly
        value={display}
        className={empty ? "text-gray-400 bg-gray-50" : "bg-gray-50"}
        tabIndex={-1}
      />
    </FormField>
  );
}
