/**
 * /onboarding/pages — pick which Facebook Page to connect.
 * Logic unchanged. Restyled with foundation components.
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { decryptToken } from "@/lib/tokenCrypto";
import { connectPage } from "./actions";
import { Card, Button } from "@/components/ui";
import type { FbPage } from "@/app/api/auth/facebook/callback/route";

interface SessionData { pages: FbPage[]; expiresAt: number }

function readSession(): FbPage[] | null {
  const raw = cookies().get("__fb_session")?.value;
  if (!raw) return null;
  try {
    const json = decryptToken(raw);
    const data = JSON.parse(json) as SessionData;
    if (Date.now() > data.expiresAt) return null;
    return data.pages;
  } catch { return null; }
}

export default function PagesPage({
  searchParams,
}: {
  searchParams: { error?: string };
}) {
  const pages = readSession();
  if (!pages) redirect("/onboarding?error=session_expired");

  const errorMsg = searchParams.error === "no_page_selected"
    ? "Please select a page to continue."
    : searchParams.error === "page_not_found"
    ? "Selected page not found — please try again."
    : null;

  return (
    <Card className="space-y-5">
      {/* Header */}
      <div>
        <h1 className="text-xl font-bold text-ink">Choose your Facebook Page</h1>
        <p className="mt-1.5 text-sm text-gray-500">
          Velolead will receive leads from this page and auto-respond within 60 seconds.
        </p>
      </div>

      {/* Error */}
      {errorMsg && (
        <div className="flex gap-2.5 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          <span className="shrink-0">⚠</span>
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Page picker */}
      <form action={connectPage} className="space-y-4">
        <div className="space-y-2">
          {pages.map((page, i) => (
            <label
              key={page.id}
              className="flex items-center gap-3 p-4 border border-border rounded-xl cursor-pointer hover:bg-canvas has-[:checked]:border-brand has-[:checked]:bg-brand/5 transition-colors"
            >
              <input
                type="radio"
                name="pageId"
                value={page.id}
                defaultChecked={i === 0}
                className="w-4 h-4 accent-brand shrink-0"
              />
              <div className="min-w-0">
                <p className="font-semibold text-sm text-ink truncate">{page.name}</p>
                {page.category && (
                  <p className="text-xs text-gray-400 mt-0.5">{page.category}</p>
                )}
              </div>
            </label>
          ))}
        </div>

        <Button type="submit" variant="primary" size="lg" className="w-full">
          Connect this page →
        </Button>
      </form>

      {/* Wrong account? */}
      <p className="text-center text-xs text-gray-400">
        Don&apos;t see your page?{" "}
        <a href="/api/auth/facebook" className="text-brand hover:underline font-medium">
          Try a different account
        </a>
      </p>
    </Card>
  );
}
