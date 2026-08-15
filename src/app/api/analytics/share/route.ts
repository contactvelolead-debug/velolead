import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/auth/currentUser";
import { makeReportToken } from "@/lib/reportToken";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const schema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
});

export async function POST(req: NextRequest) {
  const session = await getCurrentUser();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = schema.safeParse(await req.json());
  if (!body.success) {
    return NextResponse.json({ error: "Invalid month" }, { status: 400 });
  }

  const token = makeReportToken(session.org.id, body.data.month);
  return NextResponse.json({
    url: `${env.NEXT_PUBLIC_APP_URL}/report/${token}`,
  });
}
