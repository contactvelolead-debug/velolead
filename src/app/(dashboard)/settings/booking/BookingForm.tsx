"use client";

import { useState, useTransition } from "react";
import { Card, FormField, Input, Select, Button, Toggle } from "@/components/ui";
import { saveBookingConfig } from "./actions";

export interface BookingWindow { day: number; start: string; end: string }

export interface BookingFormValues {
  enabled:          boolean;
  availability:     BookingWindow[];
  slotMinutes:      number;
  durationMins:     number;
  maxPerSlot:       number;
  maxPerDay:        number;
  minNoticeMinutes: number;
  horizonDays:      number;
  holdMinutes:      number;
  offerCount:       number;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function BookingForm({
  initial,
  targetOrgId,
}: {
  initial:      BookingFormValues;
  /** Set when an agency is configuring one of ITS client businesses. */
  targetOrgId?: string;
}) {
  const [v, setV]          = useState<BookingFormValues>(initial);
  const [saved, setSaved]  = useState(false);
  const [error, setError]  = useState<string | null>(null);
  const [isPending, start] = useTransition();

  function set<K extends keyof BookingFormValues>(key: K, value: BookingFormValues[K]) {
    setV((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
    setError(null);
  }

  function setWindow(i: number, patch: Partial<BookingWindow>) {
    set("availability", v.availability.map((w, idx) => (idx === i ? { ...w, ...patch } : w)));
  }

  function addWindow() {
    // Weekday evening is the realistic default for an Indian SME owner making calls.
    set("availability", [...v.availability, { day: 1, start: "19:00", end: "20:30" }]);
  }

  function removeWindow(i: number) {
    set("availability", v.availability.filter((_, idx) => idx !== i));
  }

  function handleSave() {
    setError(null);
    start(async () => {
      const r = await saveBookingConfig(v, targetOrgId);
      if (r.error) { setError(r.error); return; }
      setSaved(true);
    });
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="font-semibold text-sm text-ink">Let the AI book a time</p>
            <p className="text-xs text-gray-500 leading-relaxed mt-1">
              When a lead is ready to go ahead, the AI offers them times{" "}
              <strong>you</strong> chose below and locks one in — instead of saying
              &ldquo;our team will contact you shortly&rdquo; and losing the moment.
            </p>
          </div>
          <Toggle checked={v.enabled} onChange={(next) => set("enabled", next)} />
        </div>

        {!v.enabled ? (
          <p className="text-xs text-gray-500 leading-relaxed">
            Booking is off. Hot leads behave exactly as they do today — you get the
            alert and call them yourself.
          </p>
        ) : (
          <>
            {/* ── Availability ─────────────────────────────────────────── */}
            <div className="space-y-3 border border-border rounded-lg p-3.5">
              <div>
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                  When you&apos;re available (IST)
                </p>
                <p className="text-xs text-gray-500 leading-relaxed mt-1">
                  The AI can <strong>only</strong> ever offer times inside these windows.
                  It never invents a time of its own.
                </p>
              </div>

              {v.availability.length === 0 && (
                <p className="text-xs text-hot">
                  Add at least one window — booking can&apos;t turn on without one.
                </p>
              )}

              <div className="space-y-2">
                {v.availability.map((w, i) => (
                  <div key={i} className="flex flex-wrap items-end gap-2">
                    <Select
                      aria-label="Day"
                      value={w.day}
                      onChange={(e) => setWindow(i, { day: Number(e.target.value) })}
                      className="flex-1 min-w-[130px]"
                    >
                      {DAYS.map((d, idx) => <option key={idx} value={idx}>{d}</option>)}
                    </Select>
                    <Input
                      aria-label="Start time"
                      type="time"
                      value={w.start}
                      onChange={(e) => setWindow(i, { start: e.target.value })}
                      className="w-[110px]"
                    />
                    <span className="pb-2.5 text-sm text-gray-400">to</span>
                    <Input
                      aria-label="End time"
                      type="time"
                      value={w.end}
                      onChange={(e) => setWindow(i, { end: e.target.value })}
                      className="w-[110px]"
                    />
                    <Button variant="ghost" size="sm" onClick={() => removeWindow(i)} aria-label="Remove window">
                      ✕
                    </Button>
                  </div>
                ))}
              </div>

              <Button variant="secondary" size="sm" onClick={addWindow}>+ Add a window</Button>
            </div>

            {/* ── Capacity ─────────────────────────────────────────────── */}
            <div className="space-y-3 border border-border rounded-lg p-3.5">
              <div>
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                  How much you can handle
                </p>
                <p className="text-xs text-gray-500 leading-relaxed mt-1">
                  This is what makes the timing intelligent. Set <strong>1 per slot</strong>{" "}
                  for site visits or clinic appointments. Set <strong>5</strong> for a calling
                  window — the first 5 leads get 7:00 PM, the sixth automatically rolls to 7:30 PM,
                  and once the day is full the next lead is offered tomorrow.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="Leads per time slot" htmlFor="maxPerSlot" hint="1 = one-to-one appointment.">
                  <Input id="maxPerSlot" type="number" min={1} max={20}
                    value={v.maxPerSlot} onChange={(e) => set("maxPerSlot", Number(e.target.value))} />
                </FormField>
                <FormField label="Maximum per day" htmlFor="maxPerDay" hint="Stops one evening absorbing forty calls.">
                  <Input id="maxPerDay" type="number" min={1} max={100}
                    value={v.maxPerDay} onChange={(e) => set("maxPerDay", Number(e.target.value))} />
                </FormField>
                <FormField label="Appointment length (min)" htmlFor="durationMins" hint="How long you need per lead.">
                  <Input id="durationMins" type="number" min={10} max={240}
                    value={v.durationMins} onChange={(e) => set("durationMins", Number(e.target.value))} />
                </FormField>
                <FormField label="Slot spacing (min)" htmlFor="slotMinutes" hint="How your windows are divided up.">
                  <Input id="slotMinutes" type="number" min={15} max={120}
                    value={v.slotMinutes} onChange={(e) => set("slotMinutes", Number(e.target.value))} />
                </FormField>
                <FormField label="Minimum notice (min)" htmlFor="minNoticeMinutes" hint="Never offer a time sooner than this.">
                  <Input id="minNoticeMinutes" type="number" min={0} max={1440}
                    value={v.minNoticeMinutes} onChange={(e) => set("minNoticeMinutes", Number(e.target.value))} />
                </FormField>
                <FormField label="Book up to (days ahead)" htmlFor="horizonDays" hint="How far ahead leads can book.">
                  <Input id="horizonDays" type="number" min={1} max={30}
                    value={v.horizonDays} onChange={(e) => set("horizonDays", Number(e.target.value))} />
                </FormField>
                <FormField label="Options offered" htmlFor="offerCount" hint="How many times the lead picks from (2–4).">
                  <Input id="offerCount" type="number" min={2} max={4}
                    value={v.offerCount} onChange={(e) => set("offerCount", Number(e.target.value))} />
                </FormField>
                <FormField label="Hold a slot for (min)" htmlFor="holdMinutes" hint="How long an undecided lead reserves the times offered.">
                  <Input id="holdMinutes" type="number" min={5} max={1440}
                    value={v.holdMinutes} onChange={(e) => set("holdMinutes", Number(e.target.value))} />
                </FormField>
              </div>
            </div>

            <p className="text-xs text-gray-500 leading-relaxed">
              You stay in control: every booking is pushed to your WhatsApp the moment
              it happens, and replying <strong>cancel</strong> calls it off and tells
              the lead. The AI never discusses price or terms while booking.
            </p>
          </>
        )}

        <div className="flex items-center gap-3 flex-wrap">
          <Button variant="primary" onClick={handleSave} loading={isPending}>
            Save booking settings
          </Button>
          {saved && <p className="text-sm text-valid font-medium">✓ Saved.</p>}
          {error && <p className="text-sm text-hot">{error}</p>}
        </div>
      </Card>
    </div>
  );
}
