/**
 * Next.js edge middleware.
 *
 * Two jobs:
 *   1. Run Clerk's auth middleware so protected server components can call auth().
 *   2. Inject the current pathname into a request header so server-side layouts
 *      can read it via headers() — used by the dashboard layout to avoid a
 *      redirect loop when gating by subscription status.
 */
import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export default clerkMiddleware((_, req: NextRequest) => {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-pathname", req.nextUrl.pathname);
  return NextResponse.next({ request: { headers: requestHeaders } });
});

export const config = {
  matcher: [
    // Skip Next.js internals and static assets
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
