/**
 * GET /api/auth/facebook/callback
 *
 * Facebook redirects here after the user authorises (or denies) the app.
 *
 * Happy path:
 *   1. Verify CSRF state
 *   2. Exchange code → short-lived user token
 *   3. Exchange short-lived → long-lived user token (60-day expiry)
 *   4. GET /me/accounts → page list with permanent page tokens
 *   5. Encrypt page list into a short-lived session cookie
 *   6. Redirect to /onboarding/pages for the user to pick a page
 */
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { encryptToken } from "@/lib/tokenCrypto";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";

const GRAPH_VERSION = "v19.0";
const isProd = process.env.NODE_ENV === "production";

export interface FbPage {
  id:           string;
  name:         string;
  accessToken:  string; // permanent page token from /me/accounts
  category?:    string;
}

/**
 * Describe a failed Graph response WITHOUT carrying its body into a log line.
 *
 * These errors were built as `Token exchange failed: ${await res.text()}` and the
 * catch at the bottom logs `String(err)` — so the raw upstream body reached the
 * application log. /me/accounts is requested with `fields=...,access_token`, so a
 * partial or error body there can contain PERMANENT PAGE TOKENS, and this file
 * already handles the app secret and two user tokens besides. A secret in a log
 * is a secret in every backup and every log shipper that log reaches.
 *
 * The status and a scrubbed excerpt are enough to debug; anything token-shaped is
 * replaced before it can be stored.
 */
async function describeGraphFailure(label: string, res: Response): Promise<Error> {
  let excerpt = "";
  try {
    excerpt = (await res.text()).slice(0, 300);
  } catch {
    excerpt = "(body unreadable)";
  }
  const scrubbed = excerpt
    // "access_token":"EAA..."  /  access_token=EAA...
    .replace(/("?(?:access_token|client_secret|code)"?\s*[:=]\s*"?)[^",&\s}]+/gi, '$1[redacted]')
    // Any bare Facebook-looking token that slipped through another key name.
    .replace(/\bEA[A-Za-z0-9_-]{20,}/g, "[redacted]");
  return new Error(`${label} (HTTP ${res.status}): ${scrubbed}`);
}

export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.redirect(new URL("/sign-in", req.url));
  }

  const p     = new URL(req.url).searchParams;
  const code  = p.get("code");
  const state = p.get("state");
  const error = p.get("error");

  // User denied the OAuth dialog
  if (error) {
    logger.warn({ error, description: p.get("error_description") }, "Facebook OAuth denied");
    return NextResponse.redirect(new URL("/onboarding?error=denied", req.url));
  }

  if (!code || !state) {
    return NextResponse.redirect(new URL("/onboarding?error=missing_params", req.url));
  }

  // ── CSRF check ────────────────────────────────────────────────────────────
  const storedState = req.cookies.get("__fb_state")?.value;
  if (!storedState || storedState !== state) {
    logger.warn({}, "Facebook OAuth: state mismatch — possible CSRF");
    return NextResponse.redirect(new URL("/onboarding?error=state_mismatch", req.url));
  }

  const callback = `${env.NEXT_PUBLIC_APP_URL}/api/auth/facebook/callback`;

  try {
    // ── Step 1: code → short-lived user token ─────────────────────────────
    const tokenUrl = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`);
    tokenUrl.searchParams.set("client_id",     env.META_APP_ID);
    tokenUrl.searchParams.set("client_secret", env.META_APP_SECRET);
    tokenUrl.searchParams.set("redirect_uri",  callback);
    tokenUrl.searchParams.set("code",          code);

    const tokenRes = await fetchWithTimeout(tokenUrl.toString());
    if (!tokenRes.ok) throw await describeGraphFailure("Token exchange failed", tokenRes);
    const { access_token: shortToken } = await tokenRes.json() as { access_token: string };

    // ── Step 2: short-lived → long-lived user token (60 days) ────────────
    const llUrl = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`);
    llUrl.searchParams.set("grant_type",         "fb_exchange_token");
    llUrl.searchParams.set("client_id",          env.META_APP_ID);
    llUrl.searchParams.set("client_secret",      env.META_APP_SECRET);
    llUrl.searchParams.set("fb_exchange_token",  shortToken);

    const llRes = await fetchWithTimeout(llUrl.toString());
    if (!llRes.ok) throw await describeGraphFailure("Long-lived token exchange failed", llRes);
    const { access_token: longToken } = await llRes.json() as { access_token: string };

    // ── Step 3: /me/accounts → permanent page tokens ──────────────────────
    const acctUrl = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/me/accounts`);
    acctUrl.searchParams.set("access_token", longToken);
    acctUrl.searchParams.set("fields",       "id,name,access_token,category");

    const acctRes = await fetchWithTimeout(acctUrl.toString());
    if (!acctRes.ok) throw await describeGraphFailure("/me/accounts failed", acctRes);
    const { data: rawPages } = await acctRes.json() as {
      data: { id: string; name: string; access_token: string; category?: string }[];
    };

    if (!rawPages || rawPages.length === 0) {
      return NextResponse.redirect(new URL("/onboarding?error=no_pages", req.url));
    }

    const pages: FbPage[] = rawPages.map((p) => ({
      id:          p.id,
      name:        p.name,
      accessToken: p.access_token,
      category:    p.category,
    }));

    // ── Step 4: encrypt page list into session cookie ─────────────────────
    // The page tokens are sensitive — encrypt before storing in a cookie.
    const sessionJson = JSON.stringify({ pages, expiresAt: Date.now() + 15 * 60 * 1000 });
    const encryptedSession = encryptToken(sessionJson);

    const res = NextResponse.redirect(new URL("/onboarding/pages", req.url));

    res.cookies.delete("__fb_state"); // CSRF token consumed
    res.cookies.set("__fb_session", encryptedSession, {
      httpOnly: true,
      sameSite: "strict",
      maxAge:   900, // 15 minutes
      secure:   isProd,
      path:     "/",
    });

    logger.info({ userId, pageCount: pages.length }, "Facebook OAuth complete — redirecting to page selection");
    return res;

  } catch (err) {
    logger.error({ err: String(err) }, "Facebook OAuth callback error");
    return NextResponse.redirect(new URL("/onboarding?error=oauth_failed", req.url));
  }
}
