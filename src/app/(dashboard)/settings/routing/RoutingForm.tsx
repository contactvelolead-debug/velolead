"use client";

import { useState } from "react";
import { Card, Input, Select, Button } from "@/components/ui";
import type { RoutingConfig, AreaRule, TypeRule } from "@/core/routing/routeLead";

interface User { id: string; name: string | null; email: string; role: string }

interface Props {
  config:      RoutingConfig;
  salespeople: User[];
  counts:      Record<string, number>; // userId → leads assigned in last 30 days
}

const STRATEGY_LABELS: Record<string, string> = {
  ROUND_ROBIN:  "Round-robin",
  BY_AREA:      "By area / pincode",
  BY_LEAD_TYPE: "By lead type",
};
const STRATEGY_DESCS: Record<string, string> = {
  ROUND_ROBIN:  "distribute evenly across the team",
  BY_AREA:      "assign by the lead's city or pincode",
  BY_LEAD_TYPE: "assign by a keyword in the enquiry",
};

export function RoutingForm({ config, salespeople, counts }: Props) {
  const [strategy,  setStrategy]  = useState<RoutingConfig["strategy"]>(config.strategy);
  const [areaRules, setAreaRules] = useState<AreaRule[]>(config.areaRules ?? []);
  const [typeRules, setTypeRules] = useState<TypeRule[]>(config.typeRules ?? []);
  const [saving,    setSaving]    = useState(false);
  const [saved,     setSaved]     = useState(false);
  const [error,     setError]     = useState<string | null>(null);

  async function handleSave() {
    setSaving(true); setSaved(false); setError(null);
    try {
      const res = await fetch("/api/settings/routing", {
        method:  "PUT",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ strategy, areaRules, typeRules }),
      });
      if (!res.ok) throw new Error("Save failed");
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch {
      setError("Could not save — please try again.");
    } finally {
      setSaving(false);
    }
  }

  const repOptions = salespeople.map((u) => ({
    value: u.id,
    label: u.name ? `${u.name} (${u.email})` : u.email,
  }));

  const maxCount = Math.max(1, ...Object.values(counts));

  return (
    <div className="space-y-4">
      {/* ── Live assignment counts ─────────────────────────────────────── */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-ink">Live assignment balance</p>
          <span className="text-xs text-gray-400">last 30 days</span>
        </div>

        {salespeople.length === 0 ? (
          <p className="text-sm text-gray-400">No team members yet.</p>
        ) : (
          <div className="space-y-2.5">
            {salespeople.map((u) => {
              const count = counts[u.id] ?? 0;
              const pct   = (count / maxCount) * 100;
              return (
                <div key={u.id} className="space-y-1">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-ink truncate">{u.name ?? u.email}</span>
                    <span className="text-gray-400 shrink-0 ml-2">{count} lead{count !== 1 ? "s" : ""}</span>
                  </div>
                  <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full bg-brand rounded-full transition-all" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* ── Strategy selector ──────────────────────────────────────────── */}
      <Card className="space-y-2.5">
        <p className="text-sm font-semibold text-ink mb-1">Routing strategy</p>
        {(["ROUND_ROBIN", "BY_AREA", "BY_LEAD_TYPE"] as const).map((s) => (
          <label
            key={s}
            className="flex items-start gap-3 p-3 border border-border rounded-lg cursor-pointer hover:bg-canvas has-[:checked]:border-brand has-[:checked]:bg-brand/5 transition-colors"
          >
            <input
              type="radio"
              name="strategy"
              value={s}
              checked={strategy === s}
              onChange={() => setStrategy(s)}
              className="mt-0.5 w-4 h-4 accent-brand shrink-0"
            />
            <span className="text-sm">
              <strong className="text-ink">{STRATEGY_LABELS[s]}</strong>
              <span className="text-gray-500"> — {STRATEGY_DESCS[s]}</span>
            </span>
          </label>
        ))}
      </Card>

      {/* ── Area rules ─────────────────────────────────────────────────── */}
      {strategy === "BY_AREA" && (
        <RuleSection
          title="Area / pincode rules"
          hint="Match the lead's city or pincode. First match wins; unmatched leads fall back to round-robin."
          rules={areaRules}
          field="match"
          placeholder="e.g. 110001 or Mumbai"
          repOptions={repOptions}
          onChange={(r) => setAreaRules(r as AreaRule[])}
        />
      )}

      {/* ── Lead-type rules ────────────────────────────────────────────── */}
      {strategy === "BY_LEAD_TYPE" && (
        <RuleSection
          title="Lead type rules"
          hint="Match a keyword in the enquiry message. First match wins; unmatched leads fall back to round-robin."
          rules={typeRules}
          field="keyword"
          placeholder="e.g. villa or plot"
          repOptions={repOptions}
          onChange={(r) => setTypeRules(r as TypeRule[])}
        />
      )}

      {/* ── Save ───────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-3">
        <Button variant="primary" onClick={handleSave} loading={saving}>
          {saved ? "Saved ✓" : "Save routing config"}
        </Button>
        {error && <p className="text-sm text-hot">{error}</p>}
      </div>
    </div>
  );
}

// ── Generic rule section ────────────────────────────────────────────────────

type AnyRule = { match?: string; keyword?: string; userId: string };

function RuleSection({
  title, hint, rules, field, placeholder, repOptions, onChange,
}: {
  title:       string;
  hint:        string;
  rules:       AnyRule[];
  field:       "match" | "keyword";
  placeholder: string;
  repOptions:  { value: string; label: string }[];
  onChange:    (rules: AnyRule[]) => void;
}) {
  function add() {
    onChange([...rules, { [field]: "", userId: repOptions[0]?.value ?? "" }]);
  }
  function remove(i: number) {
    onChange(rules.filter((_, j) => j !== i));
  }
  function update(i: number, key: "match" | "keyword" | "userId", value: string) {
    const next = [...rules];
    (next[i] as Record<string, string>)[key] = value;
    onChange(next);
  }

  return (
    <Card className="space-y-3">
      <div>
        <p className="text-sm font-semibold text-ink">{title}</p>
        <p className="text-xs text-gray-500 mt-0.5">{hint}</p>
      </div>

      <div className="space-y-2">
        {rules.map((rule, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input
              value={rule[field] ?? ""}
              onChange={(e) => update(i, field, e.target.value)}
              placeholder={placeholder}
              className="flex-1"
            />
            <span className="text-xs text-gray-400 whitespace-nowrap hidden sm:inline">→</span>
            <Select
              value={rule.userId}
              onChange={(e) => update(i, "userId", e.target.value)}
              className="flex-1"
            >
              {repOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
            <button
              type="button"
              onClick={() => remove(i)}
              className="shrink-0 w-9 h-9 flex items-center justify-center text-hot bg-red-50 hover:bg-red-100 rounded-lg font-bold transition-colors"
              aria-label="Remove rule"
            >
              ×
            </button>
          </div>
        ))}
      </div>

      <Button variant="secondary" size="sm" onClick={add}>+ Add rule</Button>
    </Card>
  );
}
