"use server";
/**
 * Channel settings server actions:
 *   • sendTestMessage  — test send through an existing channel implementation.
 *   • connectWhatsApp  — upsert the org's per-org WhatsApp creds (token encrypted).
 *   • disconnectWhatsApp — clear the org's WhatsAppAccount row.
 *
 * All mutations are ADMIN-gated and orgId comes from the session (never the client).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { AdminRequiredError } from "@/auth/requireAdmin";
import { requireManagedOrg, ManagedOrgAccessError } from "@/auth/requireManagedOrg";
import { emailChannel, whatsappChannel } from "@/messaging";
import type { MessageChannel } from "@/messaging/MessageChannel";
import { getOrgWhatsAppCreds } from "@/core/org/whatsappCreds";
import {
  isGupshupOnboardingConfigured,
  createPartnerApp,
  setAppCallbackUrl,
  generateEmbedLink,
  getAppApiKey,
  getAppDetails,
  ensureDefaultTemplates,
  refreshDefaultTemplates,
  inboundCallbackUrl,
  sanitizeGupshupAppName,
} from "@/messaging/whatsapp/providers/gupshupOnboarding";
import { db } from "@/db/prisma";
import { TEMPLATE_STATUS_SELF_MANAGED, TEMPLATE_STATUS_PROVISION_FAILED } from "@/messaging/whatsapp/waCreds";
import { encryptToken, decryptToken } from "@/lib/tokenCrypto";
import { listAppTemplates, safeGupshupBaseUrl } from "@/messaging/whatsapp/providers/gupshup";
import { logger } from "@/lib/logger";

type ChannelKey = "whatsapp" | "email";

const CHANNELS: Record<ChannelKey, MessageChannel> = {
  whatsapp: whatsappChannel,
  email:    emailChannel,
};

/**
 * Map an authorization failure to a user-visible message.
 * Rethrows anything else (including Next's redirect) untouched.
 */
function authError(err: unknown, verb: string): { error: string } {
  if (err instanceof AdminRequiredError)     return { error: `Only admins can ${verb}.` };
  if (err instanceof ManagedOrgAccessError)  return { error: "You don't manage this business." };
  throw err;
}

export async function sendTestMessage(
  channelKey: ChannelKey,
  destination: string,
  targetOrgId?: string,
): Promise<{ ok?: boolean; error?: string }> {
  let orgId: string;
  try {
    // ADMIN-only: test sends spend on real providers. targetOrgId lets an agency
    // test a client's connection; requireManagedOrg proves they manage it.
    ({ orgId } = await requireManagedOrg(targetOrgId));
  } catch (err) {
    return authError(err, "send test messages");
  }

  const dest = destination.trim();
  if (!dest) return { error: "Enter a destination first." };

  const channel = CHANNELS[channelKey];
  if (!channel) return { error: "Unknown channel." };

  const to =
    channelKey === "email"
      ? { email: dest, phone: null, name: "Velolead test" }
      : { phone: dest, email: null, name: "Velolead test" };

  // Test from the org's OWN WhatsApp number when connected (env fallback in dev).
  // Ignored by email/sms.
  const waCreds = channelKey === "whatsapp" ? await getOrgWhatsAppCreds(orgId) : null;

  try {
    await channel.send({
      to,
      subject: "Velolead test message",
      body:    "✅ Test message from Velolead. If you can read this, your leads will get answered here.",
      leadId:  "test",
      waCreds,
    });
    return { ok: true };
  } catch (err) {
    // The provider's own message is kept — for a test send it is the useful part
    // ("template not approved", "number not on WhatsApp"). Only the fallback had
    // to change: "check your configuration" told the reader nothing they could do.
    return {
      error:
        err instanceof Error
          ? err.message
          : "Couldn't send. Check the connection above, then try again.",
    };
  }
}

// ── Per-org WhatsApp connect / disconnect ─────────────────────────────────────

type ConnectResult = { ok?: boolean; error?: string };

const connectSchema = z.object({
  // Meta Cloud API: the Meta Phone Number ID. Gupshup: derived from appName below,
  // so the field is optional and validated per-provider in connectWhatsApp().
  phoneNumberId:      z.string().trim().max(60).optional(),
  wabaId:             z.string().trim().max(60).optional(),
  displayPhoneNumber: z.string().trim().max(40).optional(),
  // Optional on UPDATE (kept if blank); required when no row exists yet.
  accessToken:        z.string().trim().max(4000).optional(),
  mode:               z.enum(["cloud_api", "coexistence"]),
  templateLanguage:   z.string().trim().max(20).optional(),
  // Send transport. "meta_cloud" = Meta Graph API directly (default, unchanged).
  // "gupshup" = the org's OWN Gupshup account — no Velolead partner account needed.
  provider:           z.enum(["meta_cloud", "gupshup"]).default("meta_cloud"),
  // Gupshup only (ignored for meta_cloud):
  gupshupAppName:     z.string().trim().max(80).optional(),
  gupshupSourceNumber: z.string().trim().max(20).optional(),
  gupshupApiBaseUrl:  z.string().trim().max(200).optional(),
  templates: z
    .object({
      leadReply:  z.string().trim().max(100).optional(),
      followUp:   z.string().trim().max(100).optional(),
      ownerAlert: z.string().trim().max(100).optional(),
    })
    .optional(),
});

/** Keep only the non-empty template names; return null when none are set. */
function cleanTemplates(t?: { leadReply?: string; followUp?: string; ownerAlert?: string }) {
  if (!t) return null;
  const out: Record<string, string> = {};
  if (t.leadReply?.trim())  out.leadReply  = t.leadReply.trim();
  if (t.followUp?.trim())   out.followUp   = t.followUp.trim();
  if (t.ownerAlert?.trim()) out.ownerAlert = t.ownerAlert.trim();
  return Object.keys(out).length ? out : null;
}

export async function connectWhatsApp(input: unknown, targetOrgId?: string): Promise<ConnectResult> {
  let orgId: string;
  let managed = false;
  try {
    // ADMIN-only: connecting WhatsApp sends from a real number and spends money.
    ({ orgId, managed } = await requireManagedOrg(targetOrgId));
  } catch (err) {
    return authError(err, "connect WhatsApp");
  }

  const parsed = connectSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid WhatsApp details." };
  const d = parsed.data;

  // ── Per-provider validation + identity resolution ─────────────────────────
  // phoneNumberId is a NOT NULL column and doubles as an inbound tenant key
  // (resolveOrgByBusinessNumberKey matches it, or providerConfig.appName /
  // .sourceNumber). Each provider supplies it differently.
  let phoneNumberId: string;
  // Nullable Json column: DbNull clears it, an object sets it.
  let providerConfig: Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue;
  // Every key inbound traffic will recognise this connection by.
  const identityKeys: string[] = [];

  if (d.provider === "gupshup") {
    const appName      = d.gupshupAppName?.trim();
    const sourceNumber = d.gupshupSourceNumber?.replace(/[^\d]/g, "");
    if (!appName)      return { error: "Gupshup App Name is required." };
    if (!sourceNumber) return { error: "Gupshup WhatsApp number is required (digits with country code)." };

    const apiBaseUrl = d.gupshupApiBaseUrl?.trim() ? safeGupshupBaseUrl(d.gupshupApiBaseUrl) : null;
    if (d.gupshupApiBaseUrl?.trim() && !apiBaseUrl) {
      return { error: "The Gupshup API address must be an https://…gupshup.io address. Leave it blank to use the default." };
    }

    // The app name is unique within Gupshup and is exactly what their inbound
    // webhook sends as `app`, so it is the natural tenant key for this org.
    phoneNumberId = appName;
    identityKeys.push(appName, sourceNumber);
    providerConfig = {
      appName,
      sourceNumber,
      ...(apiBaseUrl ? { apiBaseUrl } : {}),
      // Deliberately NO templateStatus: that field exists for PARTNER-provisioned
      // templates awaiting approval, and templatesPending() would defer first
      // contact if it were set. A manually-connected org manages its own approved
      // templates, so first contact must never be blocked here.
    };
  } else {
    const metaId = d.phoneNumberId?.trim();
    if (!metaId) return { error: "Phone Number ID is required." };
    phoneNumberId  = metaId;
    identityKeys.push(metaId);
    providerConfig = Prisma.DbNull; // clear any stale BSP config on provider switch
  }

  // ── One number / one Gupshup app per business ────────────────────────────
  // Inbound traffic finds its business by these keys, and a key shared by two
  // orgs makes that lookup ambiguous — which FAILS CLOSED, so replies silently stop
  // for BOTH businesses. An agency connecting twenty clients will make this
  // mistake eventually; refuse it here, loudly, instead of breaking two customers.
  // The error names no other business.
  const clash = await db.whatsAppAccount.findFirst({
    where: {
      orgId: { not: orgId },
      OR: identityKeys.flatMap((k) => [
        { phoneNumberId: k },
        { providerConfig: { path: ["appName"], equals: k } },
        { providerConfig: { path: ["sourceNumber"], equals: k } },
      ]),
    },
    select: { id: true },
  });
  if (clash) {
    return {
      error:
        "This WhatsApp number or Gupshup app is already connected to another business in Velolead. " +
        "Disconnect it there first — one number can only serve one business.",
    };
  }

  // Token handling: encrypt a freshly-entered token; on an update with the field
  // left blank, KEEP the previously-stored encrypted token. Never store plaintext.
  // (For Gupshup this "token" is the app's API key — same encrypt-at-rest path.)
  const existing = await db.whatsAppAccount.findUnique({
    where:  { orgId },
    select: { accessTokenEnc: true, provider: true },
  });
  const token = d.accessToken?.trim();
  let accessTokenEnc: string;
  if (token) accessTokenEnc = encryptToken(token);
  else if (existing && existing.provider === d.provider) accessTokenEnc = existing.accessTokenEnc;
  else if (existing) {
    // Switching provider reuses nothing — a Meta token is not a Gupshup API key.
    return { error: "Enter the credential for the new provider (a Meta token is not a Gupshup API key)." };
  } else return { error: "Access token is required to connect." };

  const templates = cleanTemplates(d.templates);
  const templateLanguage = d.templateLanguage?.trim() || "en";

  const row = {
    phoneNumberId,
    wabaId:             d.wabaId || null,
    displayPhoneNumber: d.displayPhoneNumber || d.gupshupSourceNumber || null,
    accessTokenEnc,
    provider:           d.provider,
    providerConfig,
    mode:               d.mode,
    templates:          templates ?? undefined,
    templateLanguage,
    status:             "connected",
  };

  // Upsert — orgId from session, strictly org-scoped (orgId is @unique).
  await db.whatsAppAccount.upsert({
    where:  { orgId },
    create: { orgId, ...row },
    update: row,
  });

  logger.info({ orgId, provider: d.provider, managed }, "WhatsApp connected manually");
  revalidateChannels(orgId, managed);
  return { ok: true };
}

export async function disconnectWhatsApp(targetOrgId?: string): Promise<ConnectResult> {
  let orgId: string;
  let managed = false;
  try {
    ({ orgId, managed } = await requireManagedOrg(targetOrgId));
  } catch (err) {
    return authError(err, "disconnect WhatsApp");
  }

  // deleteMany so disconnecting when nothing is connected is a harmless no-op.
  await db.whatsAppAccount.deleteMany({ where: { orgId } });
  revalidateChannels(orgId, managed);
  return { ok: true };
}

/** Refresh whichever page the change was made from — own settings or a client's. */
function revalidateChannels(orgId: string, managed: boolean): void {
  revalidatePath(managed ? `/agency/client/${orgId}/settings` : "/settings/channels");
}

// ── Gupshup 1-click embedded signup ───────────────────────────────────────────
// Two admin-gated, org-scoped steps. start* drives the partner APIs and returns the
// embedded-signup URL for the owner to open; finish* (called after they complete it)
// pulls the app's API key + number and persists a provider="gupshup" WhatsAppAccount.
// The partner secrets + per-app API key NEVER reach the client.

type PendingGupshup = { appId?: string; appName?: string; status?: string };

function readConfig(config: unknown): Record<string, unknown> {
  return config && typeof config === "object" && !Array.isArray(config)
    ? { ...(config as Record<string, unknown>) }
    : {};
}

export async function startGupshupOnboarding(targetOrgId?: string): Promise<{ url?: string; error?: string }> {
  let orgId: string;
  try {
    ({ orgId } = await requireManagedOrg(targetOrgId));
  } catch (err) {
    return authError(err, "connect WhatsApp");
  }

  if (!isGupshupOnboardingConfigured()) {
    return { error: "1-click connect isn’t available. Use “Connect manually” below." };
  }

  try {
    // Resume an in-progress onboarding so a retry never creates a duplicate app.
    const org     = await db.organization.findUnique({ where: { id: orgId }, select: { config: true, ingestKey: true } });
    const cfg     = readConfig(org?.config);
    const pending = cfg.gupshup as PendingGupshup | undefined;

    let appId:   string;
    let appName: string;
    if (pending?.appId) {
      appId   = pending.appId;
      appName = pending.appName ?? sanitizeGupshupAppName(orgId);
    } else {
      ({ appId, appName } = await createPartnerApp(sanitizeGupshupAppName(orgId)));
    }

    // Point inbound replies/events at our webhook BEFORE the owner finishes, so
    // messages flow the moment the number goes live (Phase 3) — no manual setup.
    // The org's OWN ingestKey, never a deployment-wide shared secret — a 1-click
    // customer must land on the same per-tenant endpoint the self-serve flow uses.
    if (!org?.ingestKey) return { error: "Could not resolve this organisation. Reload and try again." };
    await setAppCallbackUrl(appId, inboundCallbackUrl(org.ingestKey));
    const url = await generateEmbedLink(appId);

    cfg.gupshup = { appId, appName, status: "pending" } satisfies PendingGupshup;
    await db.organization.update({ where: { id: orgId }, data: { config: cfg as Prisma.InputJsonValue } });

    return { url };
  } catch (err) {
    logger.error({ orgId, err: String(err) }, "startGupshupOnboarding failed");
    return { error: err instanceof Error ? err.message : "Could not start WhatsApp signup." };
  }
}

export async function finishGupshupOnboarding(targetOrgId?: string): Promise<ConnectResult> {
  let orgId: string;
  let managed = false;
  try {
    ({ orgId, managed } = await requireManagedOrg(targetOrgId));
  } catch (err) {
    return authError(err, "connect WhatsApp");
  }

  const org     = await db.organization.findUnique({ where: { id: orgId }, select: { config: true } });
  const cfg     = readConfig(org?.config);
  const pending = cfg.gupshup as PendingGupshup | undefined;
  if (!pending?.appId) return { error: "Start the 1-click WhatsApp signup first." };

  try {
    const details = await getAppDetails(pending.appId);
    if (!details.live || !details.phone) {
      return { error: "WhatsApp signup isn’t finished yet. Complete it in the popup, then click Refresh." };
    }

    const apiKey  = await getAppApiKey(pending.appId);
    const appName = details.name ?? pending.appName ?? sanitizeGupshupAppName(orgId);

    // Best-effort: auto-create the default Hinglish templates so the owner does
    // ZERO template work. NEVER blocks connect — on failure we still connect and
    // surface a status the owner can retry (refreshGupshupTemplateStatus).
    let templateNames:  Record<string, string> | undefined;
    let templateIds:    Record<string, string> = {};
    let templateStatus = "pending";
    // Tracked separately from templateStatus so a pending BOOKING template can
    // never make templatesPending() defer first contact — see defaultTemplates.ts.
    let bookingTemplateStatus = "pending";
    try {
      const prov = await ensureDefaultTemplates(pending.appId, "en");
      templateNames  = Object.keys(prov.names).length ? (prov.names as Record<string, string>) : undefined;
      templateIds    = prov.templateIds;
      templateStatus = prov.status;
      bookingTemplateStatus = prov.bookingStatus;
    } catch (err) {
      // NOT "pending". Pending means Meta is reviewing something we submitted; this
      // is a submission that never happened, and calling it pending told the owner
      // to wait for an approval that could never come.
      templateStatus        = TEMPLATE_STATUS_PROVISION_FAILED;
      bookingTemplateStatus = TEMPLATE_STATUS_PROVISION_FAILED;
      logger.error({ orgId, appId: pending.appId, err: String(err) }, "finishGupshupOnboarding: template provisioning failed — connected without templates");
    }

    // providerConfig drives Phase-2 sends (sourceNumber + appName + templateIds) and
    // Phase-3 inbound tenant resolution (appName / sourceNumber). appId stands in for
    // the non-null phoneNumberId column (Gupshup has no Meta phone_number_id).
    const providerConfig = {
      appName,
      sourceNumber:   details.phone,
      gupshupAppId:   pending.appId,
      wabaId:         details.wabaId,
      templateIds,
      templateStatus,
      bookingTemplateStatus,
    } as Prisma.InputJsonValue;

    // templates (elementNames) → pickTemplate(); skip the field when none provisioned
    // so a transient failure never wipes existing names on re-connect.
    const templatesValue = templateNames ? (templateNames as Prisma.InputJsonValue) : undefined;
    const accessTokenEnc = encryptToken(apiKey);

    await db.whatsAppAccount.upsert({
      where: { orgId },
      create: {
        orgId,
        phoneNumberId:      pending.appId,
        displayPhoneNumber: details.phone,
        wabaId:             details.wabaId,
        accessTokenEnc,
        provider:           "gupshup",
        providerConfig,
        templates:          templatesValue,
        mode:               "cloud_api",
        templateLanguage:   "en",
        status:             "connected",
      },
      update: {
        phoneNumberId:      pending.appId,
        displayPhoneNumber: details.phone,
        wabaId:             details.wabaId,
        accessTokenEnc,
        provider:           "gupshup",
        providerConfig,
        ...(templatesValue ? { templates: templatesValue } : {}),
        status:             "connected",
      },
    });

    // Onboarding complete — drop the pending marker.
    delete cfg.gupshup;
    await db.organization.update({ where: { id: orgId }, data: { config: cfg as Prisma.InputJsonValue } });

    revalidateChannels(orgId, managed);
    return { ok: true };
  } catch (err) {
    logger.error({ orgId, err: String(err) }, "finishGupshupOnboarding failed");
    return { error: err instanceof Error ? err.message : "Could not finish WhatsApp signup." };
  }
}

/**
 * Re-check the org's Gupshup default-template approval status (PENDING → APPROVED),
 * refresh the stored template ids/names, and surface the new status. Lets the owner
 * (or the Channels UI) flip the connection to "ready" once Meta approves the templates.
 */
/**
 * The owner has created the three message templates inside their OWN Gupshup
 * account and is telling us so.
 *
 * We take them at their word for the STATUS — template creation sits behind
 * Gupshup's partner API, which a self-serve app key cannot reach, and deferring
 * their leads on an approval we can never observe would be worse than trusting.
 *
 * We do NOT take them at their word for the template IDs. Gupshup sends by UUID,
 * and its app-scoped listing endpoint accepts the app's OWN key — which is
 * exactly the key the owner gave us. So this reads their real ids here; without
 * them every template send is dead on arrival. Best-effort: unreadable ids still
 * leave the owner set up, and the send then fails with a message naming why.
 */
export async function confirmSelfManagedTemplates(
  targetOrgId?: string,
): Promise<ConnectResult> {
  let orgId: string;
  let managed = false;
  try {
    ({ orgId, managed } = await requireManagedOrg(targetOrgId));
  } catch (err) {
    return authError(err, "manage WhatsApp");
  }

  const account = await db.whatsAppAccount.findUnique({
    where:  { orgId },
    select: { provider: true, providerConfig: true, accessTokenEnc: true },
  });
  if (!account) return { error: "Connect your WhatsApp number first." };
  if (account.provider !== "gupshup") {
    return { error: "This only applies to a Gupshup connection." };
  }

  const cfg =
    account.providerConfig && typeof account.providerConfig === "object" && !Array.isArray(account.providerConfig)
      ? { ...(account.providerConfig as Record<string, unknown>) }
      : {};

  // ── Learn the template UUIDs ───────────────────────────────────────────────
  // Gupshup identifies a template to send by UUID, not by name. Without this the
  // org's templateIds map stayed empty, sendTemplate fell back to posting the
  // NAME where a UUID belongs, Gupshup rejected it, and the very first WhatsApp
  // message of a self-managed org never sent — the one failure that makes the
  // whole product look dead on day one.
  //
  // Their own API key can read their own templates (the PARTNER API cannot —
  // that is what the earlier "we can never read their status" note got wrong).
  // Strictly best-effort: any failure leaves the owner confirmed and set up, and
  // the reason is logged. It never blocks finishing setup.
  const appName = typeof cfg.appName === "string" ? cfg.appName : "";
  if (appName) {
    try {
      const rows = await listAppTemplates(
        decryptToken(account.accessTokenEnc),
        appName,
        typeof cfg.apiBaseUrl === "string" ? cfg.apiBaseUrl : undefined,
      );
      const existing =
        cfg.templateIds && typeof cfg.templateIds === "object" && !Array.isArray(cfg.templateIds)
          ? { ...(cfg.templateIds as Record<string, string>) }
          : {};
      // APPROVED wins: an org often has an old rejected draft under the same
      // name, and sending its id fails exactly like sending no id at all.
      for (const r of rows) {
        const better = r.status.toUpperCase() === "APPROVED";
        if (better || !(r.elementName in existing)) existing[r.elementName] = r.id;
      }
      if (Object.keys(existing).length) cfg.templateIds = existing;
      logger.info(
        { orgId, found: rows.length, mapped: Object.keys(existing).length },
        "confirmSelfManagedTemplates: read template ids from the org's own Gupshup app",
      );
    } catch (err) {
      logger.warn(
        { orgId, err: String(err) },
        "confirmSelfManagedTemplates: could not read template ids — sends will report the real error",
      );
    }
  }

  // Both. The owner is shown the core AND the booking templates in the checklist,
  // so their confirmation covers both — and leaving bookingTemplateStatus unset
  // is what kept appointment reminders quiet for self-managed orgs.
  cfg.templateStatus        = TEMPLATE_STATUS_SELF_MANAGED;
  cfg.bookingTemplateStatus = TEMPLATE_STATUS_SELF_MANAGED;

  await db.whatsAppAccount.update({
    where: { orgId },
    data:  { providerConfig: cfg as Prisma.InputJsonValue },
  });

  logger.info({ orgId, managed }, "WhatsApp templates marked self-managed");
  revalidateChannels(orgId, managed);
  return { ok: true };
}

export async function refreshGupshupTemplateStatus(targetOrgId?: string): Promise<{ ok?: boolean; status?: string; error?: string }> {
  let orgId: string;
  let managed = false;
  try {
    ({ orgId, managed } = await requireManagedOrg(targetOrgId));
  } catch (err) {
    return authError(err, "manage WhatsApp");
  }

  const account = await db.whatsAppAccount.findUnique({
    where:  { orgId },
    select: { provider: true, providerConfig: true },
  });
  if (!account || account.provider !== "gupshup") return { error: "Not a Gupshup connection." };

  const cfg =
    account.providerConfig && typeof account.providerConfig === "object" && !Array.isArray(account.providerConfig)
      ? { ...(account.providerConfig as Record<string, unknown>) }
      : {};
  const appId = typeof cfg.gupshupAppId === "string" ? cfg.gupshupAppId : undefined;
  if (!appId) {
    // Reached whenever the number was connected by pasting an API key: that path
    // never stores an app id, so there is nothing to check status against. The old
    // message named the missing field and left the owner with nowhere to go.
    return {
      error:
        "This number was connected manually, so we can't check your templates from here. " +
        "Create them in your Gupshup dashboard, or reconnect using 1-click signup and we'll set them up for you.",
    };
  }

  try {
    const prov = await refreshDefaultTemplates(appId);
    cfg.templateStatus = prov.status;
    // Approving the booking templates flips reminders on with no redeploy.
    cfg.bookingTemplateStatus = prov.bookingStatus;
    if (Object.keys(prov.templateIds).length) cfg.templateIds = prov.templateIds;
    const templatesValue = Object.keys(prov.names).length ? (prov.names as Prisma.InputJsonValue) : undefined;

    await db.whatsAppAccount.update({
      where: { orgId },
      data: {
        providerConfig: cfg as Prisma.InputJsonValue,
        ...(templatesValue ? { templates: templatesValue } : {}),
      },
    });
    revalidateChannels(orgId, managed);
    return { ok: true, status: prov.status };
  } catch (err) {
    logger.error({ orgId, err: String(err) }, "refreshGupshupTemplateStatus failed");
    return { error: err instanceof Error ? err.message : "Could not refresh template status." };
  }
}
