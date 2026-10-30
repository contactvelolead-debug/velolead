"use client";

import { useState, useTransition } from "react";
import { Card, FormField, Input, Select, Button, Toggle } from "@/components/ui";
import { saveNudgeConfig } from "./actions";

export interface NudgeFormValues {
  enabled:         boolean;
  intervalMinutes: number;
  maxAttempts:     number;
  quietStart:      number;
  quietEnd:        number;
  /** Human-takeover safety net, minutes. 0 = never hand back. */
  handBackMinutes: number;
}

/** 0–23 hour picker, labelled in the 12-hour form Indian owners actually read. */
function hourLabel(h: number): string {
  const suffix = h < 12 ? "AM" : "PM";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}:00 ${suffix}`;
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);

export function NudgeForm({
  initial,
  targetOrgId,
}: {
  initial:      NudgeFormValues;
  /** Set when an agency is configuring one of ITS client businesses. */
  targetOrgId?: string;
}) {
  const [v, setV]          = useState<NudgeFormValues>(initial);
  const [saved, setSaved]  = useState(false);
  const [error, setError]  = useState<string | null>(null);
  const [isPending, start] = useTransition();

  const quietOff = v.quietStart === v.quietEnd;

  function set<K extends keyof NudgeFormValues>(key: K, value: NudgeFormValues[K]) {
    setV((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
  }

  function handleSave() {
    setError(null);
    start(async () => {
      const r = await saveNudgeConfig(v, targetOrgId);
      if (r.error) { setError(r.error); return; }
      setSaved(true);
    });
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="font-semibold text-sm text-ink">Chase me until I act</p>
            <p className="text-xs text-gray-500 leading-relaxed mt-1">
              When a lead turns hot we alert you on WhatsApp, then keep reminding you
              until you mark it <strong>called</strong>, <strong>won</strong> or{" "}
              <strong>lost</strong> — so a hot lead is never quietly missed.
            </p>
          </div>
          <Toggle
            checked={v.enabled}
            onChange={(next) => set("enabled", next)}
          />
        </div>

        {v.enabled && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField
                label="Remind me every"
                htmlFor="intervalMinutes"
                hint="Minutes between reminders. Minimum 5."
              >
                <Input
                  id="intervalMinutes"
                  type="number"
                  min={5}
                  max={1440}
                  value={v.intervalMinutes}
                  onChange={(e) => set("intervalMinutes", Number(e.target.value))}
                />
              </FormField>

              <FormField
                label="Stop after"
                htmlFor="maxAttempts"
                hint="Maximum reminders for one lead before we give up."
              >
                <Input
                  id="maxAttempts"
                  type="number"
                  min={1}
                  max={50}
                  value={v.maxAttempts}
                  onChange={(e) => set("maxAttempts", Number(e.target.value))}
                />
              </FormField>
            </div>

            <div className="space-y-3 border border-border rounded-lg p-3.5">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                Quiet hours (IST)
              </p>
              <p className="text-xs text-gray-500 leading-relaxed">
                Reminders are held during these hours and delivered when the window
                reopens. A held reminder does <strong>not</strong> use up an attempt,
                so a lead that arrives overnight still gets the full set in the morning.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Pause from" htmlFor="quietStart">
                  <Select
                    id="quietStart"
                    value={v.quietStart}
                    onChange={(e) => set("quietStart", Number(e.target.value))}
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>{hourLabel(h)}</option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Resume at" htmlFor="quietEnd">
                  <Select
                    id="quietEnd"
                    value={v.quietEnd}
                    onChange={(e) => set("quietEnd", Number(e.target.value))}
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>{hourLabel(h)}</option>
                    ))}
                  </Select>
                </FormField>
              </div>
              <p className="text-xs text-gray-400">
                {quietOff
                  ? "Start and end are the same — quiet hours are OFF, reminders can arrive at any time."
                  : `Reminders pause ${hourLabel(v.quietStart)} → ${hourLabel(v.quietEnd)}.`}
              </p>
            </div>
          </>
        )}

        {!v.enabled && (
          <p className="text-xs text-gray-500 leading-relaxed">
            Reminders are off. You will still get the <strong>first</strong> alert when a
            lead turns hot — we just won&apos;t follow up if you don&apos;t act on it.
          </p>
        )}

        {/* Human-takeover safety net — deliberately outside the reminders toggle:
            turning reminders off must never leave a customer waiting forever. */}
        <div className="space-y-3 border border-border rounded-lg p-3.5">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
            When you reply to a lead yourself
          </p>
          <p className="text-xs text-gray-500 leading-relaxed">
            The AI stops answering that lead so you don&apos;t both reply. If the customer then
            writes and you don&apos;t answer within this time, the AI takes the conversation back
            and replies — and tells you. You can also hand it back any time by replying{" "}
            <strong>ai on</strong> on WhatsApp, or with <strong>Let AI continue</strong> on the lead.
          </p>
          <FormField
            label="Hand back to the AI after"
            htmlFor="handBackMinutes"
            hint="Minutes the customer waits with no reply from you. 0 = never (you must hand it back yourself). Otherwise at least 5."
          >
            <Input
              id="handBackMinutes"
              type="number"
              min={0}
              max={1440}
              value={v.handBackMinutes}
              onChange={(e) => set("handBackMinutes", Number(e.target.value))}
            />
          </FormField>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <Button variant="primary" onClick={handleSave} loading={isPending}>
            Save reminder settings
          </Button>
          {saved && <p className="text-sm text-valid font-medium">✓ Saved.</p>}
          {error && <p className="text-sm text-hot">{error}</p>}
        </div>
      </Card>
    </div>
  );
}
