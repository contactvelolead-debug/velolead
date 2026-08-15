"use client";

import { useState, useTransition } from "react";
import { saveFollowUpConfig } from "./actions";
import { Card, Toggle, Input, Textarea, Button, FormField } from "@/components/ui";
import type { OrgFollowUpConfig } from "@/core/pipeline/scheduleFollowUps";

interface StepState { delayMinutes: number; message: string }

function fmtDelay(min: number): string {
  if (min < 60)   return `${min} min`;
  if (min < 1440) return `${(min / 60).toFixed(min % 60 ? 1 : 0)} hr`;
  return `${(min / 1440).toFixed(min % 1440 ? 1 : 0)} day`;
}

export function FollowUpForm({ config }: { config: OrgFollowUpConfig }) {
  const [enabled,  setEnabled]  = useState(config.enabled);
  const [maxSteps, setMaxSteps] = useState(config.maxSteps);
  const [steps,    setSteps]    = useState<StepState[]>(
    config.steps.map((s) => ({ delayMinutes: s.delayMinutes, message: s.message ?? "" })),
  );
  const [result, setResult]  = useState<{ ok?: boolean; error?: string } | null>(null);
  const [isPending, start]   = useTransition();

  function updateStep(i: number, field: keyof StepState, value: string) {
    setSteps((prev) => {
      const next = [...prev];
      next[i] = {
        ...next[i],
        [field]: field === "delayMinutes" ? Number(value) || 0 : value,
      };
      return next;
    });
  }

  function addStep() {
    setSteps((prev) => [...prev, { delayMinutes: 1440, message: "" }]);
  }

  function removeStep(i: number) {
    setSteps((prev) => prev.filter((_, j) => j !== i));
  }

  function handleSave() {
    setResult(null);
    start(async () => {
      const r = await saveFollowUpConfig({
        enabled,
        maxSteps,
        steps: steps.map((s) => ({
          delayMinutes: s.delayMinutes,
          message:      s.message.trim() || undefined,
        })),
      });
      setResult(r);
      if (r.ok) setTimeout(() => setResult(null), 3000);
    });
  }

  return (
    <div className="space-y-4">
      {/* Enable toggle */}
      <Card>
        <Toggle
          checked={enabled}
          onChange={setEnabled}
          label="Follow-up sequence enabled"
          hint="When on, Velolead sends timed reminders until the lead replies."
        />
      </Card>

      {/* Max steps */}
      <Card className="space-y-2">
        <FormField
          label="Maximum reminders"
          hint="Only the first N steps below will be scheduled (0 disables follow-ups)."
        >
          <Input
            type="number"
            min={0}
            max={10}
            value={maxSteps}
            onChange={(e) => setMaxSteps(Number(e.target.value) || 0)}
            className="w-28"
          />
        </FormField>
      </Card>

      {/* Steps */}
      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-ink">Reminder steps</p>
          <span className="text-xs text-gray-400">{steps.length} defined</span>
        </div>

        {steps.map((step, i) => {
          const active = i < maxSteps && enabled;
          return (
            <div
              key={i}
              className={`rounded-lg border p-3 space-y-3 ${active ? "border-border" : "border-dashed border-gray-200 opacity-60"}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-ink">
                  Step {i + 1}
                  <span className="ml-2 text-xs font-normal text-gray-400">
                    fires {fmtDelay(step.delayMinutes)} after first response
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => removeStep(i)}
                  className="px-2 py-1 text-xs font-bold text-hot bg-red-50 hover:bg-red-100 rounded-md transition-colors"
                >
                  Remove
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-[160px_1fr] gap-3">
                <FormField label="Delay (minutes)">
                  <Input
                    type="number"
                    min={0}
                    value={step.delayMinutes}
                    onChange={(e) => updateStep(i, "delayMinutes", e.target.value)}
                  />
                </FormField>
                <FormField label="Custom message" hint="Leave blank to use the default Hinglish reminder.">
                  <Textarea
                    rows={2}
                    value={step.message}
                    onChange={(e) => updateStep(i, "message", e.target.value)}
                    placeholder="Namaste! Aapki property enquiry ke baare mein follow up kar rahe hain…"
                  />
                </FormField>
              </div>
            </div>
          );
        })}

        <Button variant="secondary" size="sm" onClick={addStep}>+ Add step</Button>
      </Card>

      {/* Save */}
      <div className="flex items-center gap-3">
        <Button variant="primary" onClick={handleSave} loading={isPending}>
          {result?.ok ? "Saved ✓" : "Save follow-up config"}
        </Button>
        {result?.error && <p className="text-sm text-hot">{result.error}</p>}
      </div>
    </div>
  );
}
