
/**
 * Fetches full lead field_data from the Meta Graph API and maps it to a
 * NormalizedLead ready for ingestLead().
 *
 * Called by the WORKER only — never in the webhook request path.
 *
 * Token resolution (in order):
 *   1. LeadSource row matching pageId → decrypt encryptedToken from config
 *   2. Fallback to META_PAGE_ACCESS_TOKEN env var (dev / manual setup)
 *
 * Error handling:
 *   - OAuthException (code 190) → token invalid → marks LeadSource
 *     needs_reconnect, throws GraphTokenError (worker does NOT retry)
 *   - Other Graph errors / network timeouts → throws, pg-boss retries
 */
import { z } from "zod";
import { db } from "@/db/prisma";
import { env } from "@/lib/env";
import { decryptToken } from "@/lib/tokenCrypto";
import { logger } from "@/lib/logger";
import type { NormalizedLead } from "@/sources/LeadSource";
import { normalizePhone } from "@/core/leads/normalizePhone";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import { GRAPH_VERSION } from "@/lib/metaGraphVersion";

export class GraphTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GraphTokenError";
  }
}

/**
 * Is the single-org dev fallback allowed to run?
 *
 * Exported so the TEST drives THIS function instead of a copy of it. The gate
 * was inline and the test re-declared it, so reverting to the old
 * `!== "production"` would not have failed a single test.
 *
 * Opt IN to development rather than opting OUT of production: `!== "production"`
 * is TRUE when NODE_ENV is unset — a mis-set start command, or a process manager
 * that does not export it — and this fallback routes an unknown page's leads to
 * whichever META source happens to exist first. For a tenant-routing decision the
 * default has to be the safe one, so unset means production and production fails
 * closed.
 */
export function devFallbackActive(nodeEnv: string | undefined): boolean {
  return nodeEnv === "development";
}

// ── Graph API response schema ─────────────────────────────────────────────────

const fieldDataSchema = z.object({
  id:           z.string(),
  field_data:   z.array(z.object({ name: z.string(), values: z.array(z.string()) })),
  created_time: z.string().optional(),
});

// ── LeadSource lookup ─────────────────────────────────────────────────────────

interface SourceContext {
  orgId:       string;
  sourceId:    string;
  accessToken: string;
}

async function resolveSource(pageId: string): Promise<SourceContext | null> {
  const source = await db.leadSource.findFirst({
    where: {
      type:     "META",
      isActive: true,
      config:   { path: ["pageId"], equals: pageId },
    },
    select: { id: true, orgId: true, config: true },
  });

  if (source) {
    const cfg = source.config as Record<string, string | boolean | undefined>;

    // Prefer the encrypted token set by the onboarding flow
    let accessToken: string;
    if (cfg.encryptedToken && typeof cfg.encryptedToken === "string") {
      accessToken = decryptToken(cfg.encryptedToken);
    } else if (cfg.accessToken && typeof cfg.accessToken === "string") {
      // Legacy plaintext token (manually inserted rows)
      accessToken = cfg.accessToken;
    } else {
      accessToken = env.META_PAGE_ACCESS_TOKEN;
    }

    return { orgId: source.orgId, sourceId: source.id, accessToken };
  }

  // ── Dev/single-org fallback — NEVER in production ─────────────────────────
  // This attributes a page we don't recognise to "whichever META source exists",
  // which in a multi-tenant deployment means one customer's Facebook leads
  // landing in a different customer's dashboard. It is a single-org convenience
  // only, and is gated on NODE_ENV so it cannot fire in production even if
  // META_PAGE_ACCESS_TOKEN is set. Production fails closed: no source, no lead.
  // Opt IN to development, rather than opting out of production. `!== "production"`
  // is TRUE when NODE_ENV is unset — which happens with a mis-set start command or
  // a process manager that does not export it — and this branch routes an unknown
  // page's leads to whichever META source happens to exist first. For a
  // tenant-routing decision the default has to be the safe one, not the convenient
  // one: unset now means production, and production fails closed.
  if (devFallbackActive(process.env.NODE_ENV) && env.META_PAGE_ACCESS_TOKEN) {
    const fallback = await db.leadSource.findFirst({
      where:  { type: "META", isActive: true },
      select: { id: true, orgId: true },
    });
    if (fallback) {
      logger.warn({ pageId }, "fetchLeadFromGraph: no per-page LeadSource — using DEV env fallback");
      return { orgId: fallback.orgId, sourceId: fallback.id, accessToken: env.META_PAGE_ACCESS_TOKEN };
    }
  }

  logger.error(
    { pageId },
    "fetchLeadFromGraph: no LeadSource registered for this page — refusing to guess a tenant",
  );
  return null;
}

async function markNeedsReconnect(sourceId: string, reason: string): Promise<void> {
  try {
    const source = await db.leadSource.findUnique({
      where:  { id: sourceId },
      select: { config: true },
    });
    if (!source) return;
    const current = source.config as Record<string, unknown>;
    await db.leadSource.update({
      where: { id: sourceId },
      data:  {
        config: {
          ...current,
          needsReconnect:       true,
          reconnectReason:      reason,
          reconnectDetectedAt:  new Date().toISOString(),
        },
      },
    });
    logger.warn({ sourceId, reason }, "LeadSource marked needs_reconnect");
  } catch (err) {
    logger.error({ sourceId, err: String(err) }, "markNeedsReconnect: DB update failed");
  }
}

// ── Graph API fetch ───────────────────────────────────────────────────────────

export interface FetchLeadArgs {
  leadgenId: string;
  pageId:    string;
  formId?:   string;
}

export async function fetchLeadFromGraph({
  leadgenId,
  pageId,
  formId,
}: FetchLeadArgs): Promise<NormalizedLead> {
  const ctx = await resolveSource(pageId);
  if (!ctx) {
    throw new Error(
      `fetchLeadFromGraph: no LeadSource for pageId=${pageId} and META_PAGE_ACCESS_TOKEN not set`
    );
  }

  const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${leadgenId}`);
  url.searchParams.set("access_token", ctx.accessToken);
  url.searchParams.set("fields",       "field_data,created_time");

  const res = await fetchWithTimeout(url.toString());

  if (!res.ok) {
    const bodyText = await res.text();
    let errData: { error?: { code?: number; type?: string; message?: string } } = {};
    try { errData = JSON.parse(bodyText); } catch { /* non-JSON */ }

    const isTokenInvalid =
      errData.error?.code === 190 ||
      errData.error?.type === "OAuthException";

    if (isTokenInvalid) {
      const reason = errData.error?.message ?? "Token invalid (code 190)";
      await markNeedsReconnect(ctx.sourceId, reason);
      // Throw a permanent-failure error — the worker catches this and does NOT retry
      throw new GraphTokenError(
        `Graph API token invalid for pageId=${pageId}: ${reason}`
      );
    }

    throw new Error(`Graph API ${res.status} for leadgen_id=${leadgenId}: ${bodyText}`);
  }

  const raw    = await res.json() as unknown;
  const parsed = fieldDataSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Graph API unexpected shape: ${JSON.stringify(raw).slice(0, 300)}`);
  }

  const fields: Record<string, string> = {};
  for (const f of parsed.data.field_data) {
    fields[f.name] = f.values[0] ?? "";
  }

  const normalised: NormalizedLead = {
    orgId:          ctx.orgId,
    sourceId:       ctx.sourceId,
    providerLeadId: leadgenId,
    name:           fields.full_name   ?? fields.first_name   ?? null,
    email:          fields.email       ?? null,
    phone:          normalizePhone(fields.phone_number ?? fields.mobile_number),
    rawPayload:     parsed.data,
  };

  logger.info(
    { leadgenId, pageId, formId, orgId: ctx.orgId, name: normalised.name },
    "fetchLeadFromGraph: lead mapped"
  );

  return normalised;
}
