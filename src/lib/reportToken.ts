import { createHmac } from "crypto";
import { env } from "./env";

// Token = base64url(orgId:YYYY-MM) + "." + first-22-chars-of-HMAC-SHA256
// Stateless — no DB row needed. Unforgeable without REPORT_SECRET.

export function makeReportToken(orgId: string, month: string): string {
  const payload = `${orgId}:${month}`;
  const sig = createHmac("sha256", env.REPORT_SECRET)
    .update(payload)
    .digest("base64url")
    .slice(0, 22);
  return `${Buffer.from(payload).toString("base64url")}.${sig}`;
}

export function verifyReportToken(
  token: string,
): { orgId: string; month: string } | null {
  try {
    const dot = token.lastIndexOf(".");
    if (dot < 0) return null;
    const b64 = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const payload = Buffer.from(b64, "base64url").toString("utf8");
    const expected = createHmac("sha256", env.REPORT_SECRET)
      .update(payload)
      .digest("base64url")
      .slice(0, 22);
    if (sig !== expected) return null;
    const colon = payload.indexOf(":");
    if (colon < 0) return null;
    const orgId = payload.slice(0, colon);
    const month = payload.slice(colon + 1);
    if (!/^\d{4}-\d{2}$/.test(month)) return null;
    return { orgId, month };
  } catch {
    return null;
  }
}
