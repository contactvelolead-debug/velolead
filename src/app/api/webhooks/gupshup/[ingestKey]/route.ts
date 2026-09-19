/**
 * POST /api/webhooks/gupshup/:ingestKey?t=<token>
 *
 * The older callback form, with the signed token in the query string. Kept so a
 * URL copied before the token moved into the path keeps working. New URLs use
 * /api/webhooks/gupshup/:ingestKey/:token — see the sibling [token] route.
 * All logic lives in handleGupshupInbound.
 */
import type { NextRequest } from "next/server";
import { handleGupshupInbound } from "@/sources/whatsapp/gupshupInbound";

export async function POST(
  req: NextRequest,
  { params }: { params: { ingestKey: string } },
) {
  return handleGupshupInbound(req, params.ingestKey, req.nextUrl.searchParams.get("t"));
}
