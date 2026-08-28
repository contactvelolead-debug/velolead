import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/auth/currentUser";
import { getOrgStats } from "@/core/analytics/orgStats";
import {
  currentIstMonth, istMonthRange, shiftIstMonth,
  isValidMonth as isValidIstMonth,
} from "@/core/analytics/istMonth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await getCurrentUser();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const month = req.nextUrl.searchParams.get("month") ?? currentMonth();
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return NextResponse.json({ error: "Invalid month" }, { status: 400 });
  }

  const { from, to } = monthRange(month);
  const stats = await getOrgStats(session.org.id, from, to);
  return NextResponse.json(stats);
}

function currentMonth(): string {
  // Delegates: analytics months must match the month billing counts a lead in.
  return currentIstMonth();
}

function monthRange(month: string): { from: Date; to: Date } {
  return istMonthRange(month);
}
