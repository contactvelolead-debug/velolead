/**
 * POST /api/webhooks/gupshup/:ingestKey/:token
 *
 * The callback URL every business copies into Gupshup. The signed token is a
 * path segment, so it cannot be dropped the way a query string might be.
 * All logic lives in handleGupshupInbound.
 */
import type { NextRequest } from "next/server";
import { handleGupshupInbound } from "@/sources/whatsapp/gupshupInbound";

export async function POST(
  req: NextRequest,
  { params }: { params: { ingestKey: string; token: string } },
) {
  return handleGupshupInbound(req, params.ingestKey, params.token);
}
