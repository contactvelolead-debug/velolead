"use server";
/**
 * Server action: connect a selected Facebook Page.
 *
 * Reads the encrypted page list from the session cookie, finds the chosen
 * page, encrypts the token for DB storage, creates/updates the LeadSource,
 * subscribes the page to the Meta webhook, then redirects to /leads.
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db/prisma";
import { requireOrg } from "@/auth/requireOrg";
import { encryptToken, decryptToken } from "@/lib/tokenCrypto";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import type { FbPage } from "@/app/api/auth/facebook/callback/route";
import { GRAPH_VERSION } from "@/lib/metaGraphVersion";

interface SessionData {
  pages:     FbPage[];
  expiresAt: number;
}

function readSession(): FbPage[] | null {
  const raw = cookies().get("__fb_session")?.value;
  if (!raw) return null;
  try {
    const json = decryptToken(raw);
    const data = JSON.parse(json) as SessionData;
    if (Date.now() > data.expiresAt) return null; // expired
    return data.pages;
  } catch {
    return null;
  }
}

async function subscribeWebhook(pageId: string, pageToken: string): Promise<boolean> {
  const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${pageId}/subscribed_apps`);
  url.searchParams.set("access_token",       pageToken);
  url.searchParams.set("subscribed_fields",  "leadgen");
  try {
    const res = await fetchWithTimeout(url.toString(), { method: "POST" });
    const body = await res.json() as { success?: boolean; error?: unknown };
    if (!res.ok || !body.success) {
      logger.error({ pageId, body }, "Meta webhook subscription failed");
      return false;
    }
    return true;
  } catch (err) {
    logger.error({ pageId, err: String(err) }, "Meta webhook subscription threw");
    return false;
  }
}

export async function connectPage(formData: FormData): Promise<void> {
  const { orgId } = await requireOrg();
  const pageId    = formData.get("pageId") as string | null;

  if (!pageId) redirect("/onboarding/pages?error=no_page_selected");

  const pages = readSession();
  if (!pages) redirect("/onboarding?error=session_expired");

  const page = pages.find((p) => p.id === pageId);
  if (!page) redirect("/onboarding/pages?error=page_not_found");

  // Encrypt the permanent page token for at-rest storage
  const encryptedToken = encryptToken(page.accessToken);

  // Subscribe the page to Meta's leadgen webhook field
  const webhookSubscribed = await subscribeWebhook(page.id, page.accessToken);

  // Webhook URL for reference (stored in config for display)
  const webhookUrl = `${env.NEXT_PUBLIC_APP_URL}/api/webhooks/meta`;

  const configJson = {
    pageId:           page.id,
    pageName:         page.name,
    encryptedToken,
    tokenConnectedAt: new Date().toISOString(),
    webhookSubscribed,
    webhookUrl,
    needsReconnect:   false,
  };

  // Upsert: update if a LeadSource for this page already exists, otherwise create
  const existing = await db.leadSource.findFirst({
    where: { orgId, type: "META", config: { path: ["pageId"], equals: page.id } },
    select: { id: true },
  });

  if (existing) {
    await db.leadSource.update({
      where: { id: existing.id },
      data:  { config: configJson, isActive: true, updatedAt: new Date() },
    });
    logger.info({ orgId, pageId: page.id }, "LeadSource updated (reconnect)");
  } else {
    await db.leadSource.create({
      data: {
        orgId,
        name:     `Meta Lead Ads — ${page.name}`,
        type:     "META",
        config:   configJson,
        isActive: true,
      },
    });
    logger.info({ orgId, pageId: page.id }, "LeadSource created");
  }

  // Clear the session cookie
  cookies().delete("__fb_session");

  redirect("/leads?connected=1");
}
