import { NextResponse } from "next/server";

/**
 * The un-keyed inbound webhook path is no longer active.
 * Use POST /api/webhooks/inbound/{ingestKey} instead.
 * Get your ingest key: npx prisma db seed
 */
export async function POST() {
  return NextResponse.json(
    {
      error: "This endpoint has moved. Use POST /api/webhooks/inbound/{ingestKey}",
      hint:  "Run `npx prisma db seed` to print your org's ingest key.",
    },
    { status: 410 }
  );
}
