/**
 * Keeps providerConfig.templateStatus true for Meta orgs whose templates Velolead
 * created. templatesPending() reads that value to defer first contact.
 *
 * Meta's status webhook carries a WABA id and no phone_number_id, so it cannot
 * resolve a tenant the way inbound messages do. It is therefore only ever a trigger:
 * it says "go and look", and each matching org then reads its own account with its
 * own token. Nothing in the payload is stored. If two orgs claim one WABA id, the
 * one without access gets an error from Meta and learns nothing about the other.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { db as realDb } from "@/db/prisma";
import { logger } from "@/lib/logger";
import { reportError } from "@/lib/reportError";
import { decryptToken } from "@/lib/tokenCrypto";
import { JOB_NAMES } from "@/queue/jobs";
import { ensureMetaTemplates, type MetaTemplateResult } from "@/messaging/whatsapp/providers/metaTemplates";
import { isManagedMetaConfig, TEMPLATE_STATUS_PROVISION_FAILED } from "@/messaging/whatsapp/waCreds";

type Db = Pick<PrismaClient, "whatsAppAccount">;
type Config = Record<string, unknown>;

export interface MetaTemplateDeps {
  db:      Db;
  ensure:  typeof ensureMetaTemplates;
  decrypt: (ciphertext: string) => string;
  enqueue: (orgId: string) => Promise<void>;
}

/** Imported here, not at the top, so loading this file never opens a queue connection. */
async function enqueueSync(orgId: string): Promise<void> {
  const { boss, bossReady } = await import("@/queue/boss");
  await bossReady;
  await boss.send(JOB_NAMES.SYNC_META_TEMPLATES, { orgId }, {
    singletonKey: `meta-templates:${orgId}`, // five webhooks for five templates, one read
    retryLimit:   4,
    retryDelay:   60,
    retryBackoff: true,
  });
}

const realDeps: MetaTemplateDeps = {
  db:      realDb,
  ensure:  ensureMetaTemplates,
  decrypt: decryptToken,
  enqueue: enqueueSync,
};

function readConfig(value: unknown): Config {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Config) } : {};
}

/** The config after a successful read of the account. */
export function configAfterSync(previous: unknown, result: MetaTemplateResult, now = new Date()): Config {
  const next: Config = {
    ...readConfig(previous),
    templateStatus:        result.status,
    bookingTemplateStatus: result.bookingStatus,
    templateIds:           result.templateIds,
    templateStatuses:      result.statuses,
    templatesSyncedAt:     now.toISOString(),
  };
  const failures = Object.values(result.failures);
  if (failures.length > 0) next.templateError = failures.join(" | ").slice(0, 1000);
  else delete next.templateError;
  return next;
}

/**
 * The config after we could not read the account at all. A network blip must not
 * un-approve an org that is sending fine, so a known status stands. But if nothing
 * was ever submitted, "pending" would be a false promise, so say it failed.
 */
export function configAfterFailure(previous: unknown, message: string): Config {
  const cfg = readConfig(previous);
  const submitted = Object.keys(readConfig(cfg.templateIds)).length > 0;
  const next: Config = { ...cfg, templateError: message.slice(0, 1000) };
  if (!submitted) {
    next.templateStatus        = TEMPLATE_STATUS_PROVISION_FAILED;
    next.bookingTemplateStatus = TEMPLATE_STATUS_PROVISION_FAILED;
  }
  return next;
}

export type BeginResult = { ok: true } | { error: string };

/**
 * Turn on Velolead-managed templates for one org and queue the first creation. From
 * here until approval, first contact defers instead of failing. Queueing failing is
 * not fatal: the status is already pending, and the poll picks up pending orgs.
 */
export async function beginMetaTemplateProvisioning(
  orgId: string,
  deps: MetaTemplateDeps = realDeps,
): Promise<BeginResult> {
  const account = await deps.db.whatsAppAccount.findUnique({
    where:  { orgId },
    select: { provider: true, wabaId: true, providerConfig: true },
  });
  if (!account)                          return { error: "This org has no WhatsApp connection." };
  if (account.provider !== "meta_cloud") return { error: "Only a Meta Cloud API connection can use this." };
  if (!account.wabaId)                   return { error: "This connection has no WhatsApp Business Account ID." };

  const cfg = readConfig(account.providerConfig);
  const next: Config = {
    ...cfg,
    managedTemplates:      true,
    templateStatus:        cfg.templateStatus ?? "pending",
    bookingTemplateStatus: cfg.bookingTemplateStatus ?? "pending",
  };
  await deps.db.whatsAppAccount.updateMany({
    where: { orgId, provider: "meta_cloud" },
    data:  { providerConfig: next as Prisma.InputJsonValue },
  });

  try {
    await deps.enqueue(orgId);
  } catch (err) {
    reportError(err, { job: "sync-meta-templates", orgId, impact: "Template creation queued late; the poll will retry." });
  }
  return { ok: true };
}

/**
 * Create what is missing and record what Meta says, for one org. Does nothing for an
 * org we did not provision, so manually connected numbers stay untouched. Throws on
 * failure so the job retries, after recording the failure where the owner can see it.
 */
export async function syncMetaTemplates(
  orgId: string,
  deps: MetaTemplateDeps = realDeps,
): Promise<MetaTemplateResult | null> {
  const account = await deps.db.whatsAppAccount.findUnique({
    where:  { orgId },
    select: { provider: true, wabaId: true, accessTokenEnc: true, templateLanguage: true, templates: true, providerConfig: true },
  });
  if (!account || account.provider !== "meta_cloud" || !isManagedMetaConfig(account.providerConfig)) {
    logger.info({ orgId }, "syncMetaTemplates: not a Velolead-managed Meta org, skipping");
    return null;
  }

  // updateMany so an org that disconnected or switched provider mid-sync is left alone.
  const where = { orgId, provider: "meta_cloud" };
  try {
    if (!account.wabaId) throw new Error("This connection has no WhatsApp Business Account ID.");
    const result = await deps.ensure({
      wabaId:      account.wabaId,
      accessToken: deps.decrypt(account.accessTokenEnc),
      language:    account.templateLanguage,
    });
    await deps.db.whatsAppAccount.updateMany({
      where,
      data: {
        providerConfig: configAfterSync(account.providerConfig, result) as Prisma.InputJsonValue,
        templates:      { ...readConfig(account.templates), ...result.names } as Prisma.InputJsonValue,
      },
    });
    if (Object.keys(result.failures).length > 0) {
      reportError(new Error("Meta template creation failed"), {
        job:      "sync-meta-templates",
        orgId,
        failures: result.failures,
        impact:   "A default template is missing from this org's WhatsApp account.",
      });
    }
    logger.info({ orgId, status: result.status, bookingStatus: result.bookingStatus }, "syncMetaTemplates: done");
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await deps.db.whatsAppAccount.updateMany({
      where,
      data: { providerConfig: configAfterFailure(account.providerConfig, message) as Prisma.InputJsonValue },
    });
    throw err;
  }
}

/** Called from the webhook. Queues only, makes no Graph call. Returns orgs queued. */
export async function requestTemplateRefreshForWaba(
  wabaId: string,
  deps: MetaTemplateDeps = realDeps,
): Promise<number> {
  const rows = await deps.db.whatsAppAccount.findMany({
    where:  { wabaId, provider: "meta_cloud" },
    select: { orgId: true, providerConfig: true },
  });
  const managed = rows.filter((r) => isManagedMetaConfig(r.providerConfig));
  for (const row of managed) await deps.enqueue(row.orgId);
  return managed.length;
}

/** The fallback in case a webhook never arrives: re-read every org not yet fully approved. */
export async function pollManagedMetaTemplates(deps: MetaTemplateDeps = realDeps): Promise<number> {
  const rows = await deps.db.whatsAppAccount.findMany({
    where:  { provider: "meta_cloud", status: "connected" },
    select: { orgId: true, providerConfig: true },
  });
  const due = rows.filter((r) => {
    if (!isManagedMetaConfig(r.providerConfig)) return false;
    const cfg = readConfig(r.providerConfig);
    return cfg.templateStatus !== "approved" || cfg.bookingTemplateStatus !== "approved";
  });
  for (const row of due) await deps.enqueue(row.orgId);
  return due.length;
}
