import Link from "next/link";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { PageHeader, Card, FormField, Input, Button, Badge } from "@/components/ui";
import { saveIndiaMartKey } from "./actions";

export const dynamic = "force-dynamic";

// ── helpers ───────────────────────────────────────────────────────────────────

function timeAgo(date: Date): string {
  const s = Math.floor((Date.now() - date.getTime()) / 1000);
  if (s < 60)    return "just now";
  if (s < 3600)  return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** Mask all but the last 4 chars of a string for display */
function maskKey(key: string): string {
  if (key.length <= 4) return "••••";
  return "•".repeat(Math.min(key.length - 4, 12)) + key.slice(-4);
}

// ── page ──────────────────────────────────────────────────────────────────────

export default async function IndiaMartPage() {
  const { orgId } = await requireOrg();

  const source = await db.leadSource.findFirst({
    where:  { orgId, type: "INDIAMART" },
    select: { id: true, config: true, isActive: true, updatedAt: true },
  });

  const cfg = (source?.config ?? {}) as {
    apiKey?:       string;
    lastPolledAt?: string;
    lookbackHours?: number;
  };

  const hasKey      = Boolean(cfg.apiKey);
  const lastPolled  = cfg.lastPolledAt ? new Date(cfg.lastPolledAt) : null;
  const isActive    = source?.isActive ?? false;

  // Approx next poll (pg-boss runs every 30 min from startup, not exactly from lastPolledAt)
  const nextPollApprox = lastPolled
    ? new Date(lastPolled.getTime() + 30 * 60 * 1000)
    : null;
  const nextPollLabel = nextPollApprox && nextPollApprox > new Date()
    ? `~${timeAgo(nextPollApprox).replace(" from now", "")}`
    : "soon";

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Link href="/sources" className="text-sm text-gray-500 hover:text-ink transition-colors">
          ← Sources
        </Link>
      </div>

      <PageHeader
        title="IndiaMART"
        subtitle="Velolead polls IndiaMART Lead Manager every 30 minutes and ingests new enquiries automatically."
      />

      {/* Status card */}
      <Card className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <p className="font-semibold text-sm text-ink">IndiaMART Lead Manager</p>
            <Badge variant={isActive && hasKey ? "active" : hasKey ? "unknown" : "cancelled"}>
              {isActive && hasKey ? "Live" : hasKey ? "Paused" : "Not configured"}
            </Badge>
          </div>
          <p className="text-xs text-gray-400">
            {hasKey
              ? `API key ending …${cfg.apiKey!.slice(-4)}`
              : "No API key configured"}
          </p>
          {lastPolled && (
            <div className="flex flex-wrap gap-3 text-xs text-gray-400 mt-1">
              <span>Last polled {timeAgo(lastPolled)}</span>
              <span>Next poll in {nextPollLabel}</span>
              <span>Lookback window: {cfg.lookbackHours ?? 1} hr</span>
            </div>
          )}
          {!lastPolled && hasKey && (
            <p className="text-xs text-gray-400 mt-1">
              Waiting for worker to run — first poll within 30 minutes of saving key.
            </p>
          )}
        </div>
      </Card>

      {/* API key form */}
      <Card className="space-y-4">
        <div>
          <p className="text-sm font-semibold text-ink">
            {hasKey ? "Update API key" : "Enter API key"}
          </p>
          <p className="text-xs text-gray-500 mt-1">
            Find your key in the IndiaMART Lead Manager dashboard → API → Key.
            {hasKey && (
              <span className="ml-1">
                Current key: <span className="font-mono">{maskKey(cfg.apiKey!)}</span>
              </span>
            )}
          </p>
        </div>

        <form action={saveIndiaMartKey} className="space-y-4">
          <FormField
            label="IndiaMART API key"
            htmlFor="apiKey"
            hint="Paste the key from your IndiaMART seller panel. We store it encrypted and never show it again."
          >
            <Input
              id="apiKey"
              name="apiKey"
              type="password"
              placeholder="Paste your API key here"
              autoComplete="off"
            />
          </FormField>
          <Button type="submit" variant="primary">
            {hasKey ? "Update key" : "Save key"}
          </Button>
        </form>
      </Card>

      {/* How it works */}
      <Card className="space-y-3">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
          How it works
        </p>
        <ul className="space-y-2">
          {[
            "Velolead polls IndiaMART every 30 minutes via a background worker",
            "New enquiries are ingested through the same AI qualifying pipeline as Meta leads",
            "Duplicate enquiries are deduped by IndiaMART's lead ID — no double-processing",
            "A 1-hour lookback window catches any delayed deliveries from IndiaMART",
          ].map((item, i) => (
            <li key={i} className="flex items-start gap-2 text-xs text-gray-500">
              <span className="text-brand font-bold shrink-0 mt-0.5">✓</span>
              {item}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
