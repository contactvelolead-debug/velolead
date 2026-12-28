/**
 * GET /api/auth/facebook
 *
 * Generates a CSRF state token, stores it in an HTTP-only cookie, and
 * redirects the browser to Facebook's OAuth dialog.
 *
 * Required Facebook permissions:
 *   pages_show_list     — list pages the user administers
 *   leads_retrieval     — read lead field_data
 *   pages_read_engagement — confirm page admin access
 */
import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { env } from "@/lib/env";
import { GRAPH_VERSION } from "@/lib/metaGraphVersion";

const isProd = process.env.NODE_ENV === "production";

export async function GET(req: NextRequest) {
  if (!env.META_APP_ID) {
    return NextResponse.json({ error: "META_APP_ID is not configured" }, { status: 500 });
  }

  const state    = randomBytes(32).toString("hex");
  const callback = `${env.NEXT_PUBLIC_APP_URL}/api/auth/facebook/callback`;

  const oauthUrl = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
  oauthUrl.searchParams.set("client_id",    env.META_APP_ID);
  oauthUrl.searchParams.set("redirect_uri", callback);
  oauthUrl.searchParams.set("scope",        "pages_show_list,leads_retrieval,pages_read_engagement");
  oauthUrl.searchParams.set("state",        state);
  oauthUrl.searchParams.set("response_type","code");

  const res = NextResponse.redirect(oauthUrl.toString());

  // Store state for CSRF verification in the callback.
  // sameSite: "lax" is required — Facebook returns via a cross-site redirect
  // so "strict" cookies would not be sent.
  res.cookies.set("__fb_state", state, {
    httpOnly: true,
    sameSite: "lax",
    maxAge:   600, // 10 minutes
    secure:   isProd,
    path:     "/",
  });

  return res;
}
