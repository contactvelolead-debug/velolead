"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card, FormField, Input, Textarea, Select, Toggle, Button, EmptyState } from "@/components/ui";
import { createOffering, updateOffering, deleteOffering } from "./actions";
import { OFFERING_KINDS } from "./offeringKinds";

interface Offering {
  id:          string;
  name:        string;
  kind:        string;
  description: string | null;
  priceText:   string | null;
  options:     string[];
  active:      boolean;
}

const KIND_LABELS: Record<string, string> = {
  product: "Product",
  service: "Service",
  course:  "Course",
  package: "Package",
  other:   "Other",
};

// A single editable offering — used both for existing rows (has id) and for a
// brand-new draft (no id). Save routes to update vs. create accordingly.
function OfferingCard({
  offering,
  onSaved,
  onCancelDraft,
  targetOrgId,
}: {
  offering?: Offering;
  onSaved: () => void;
  onCancelDraft?: () => void;
  /** Set when an agency is editing one of ITS client businesses. */
  targetOrgId?: string;
}) {
  const isNew = !offering;
  const [name,        setName]        = useState(offering?.name ?? "");
  const [kind,        setKind]        = useState(offering?.kind ?? "product");
  const [description, setDescription] = useState(offering?.description ?? "");
  const [priceText,   setPriceText]   = useState(offering?.priceText ?? "");
  const [optionsText, setOptionsText] = useState((offering?.options ?? []).join("\n"));
  const [active,      setActive]      = useState(offering?.active ?? true);
  const [error,       setError]       = useState<string | null>(null);
  const [saved,       setSaved]       = useState(false);
  const [isPending,   start]          = useTransition();

  function handleSave() {
    setError(null); setSaved(false);
    const options = optionsText.split("\n").map((o) => o.trim()).filter(Boolean);
    const payload = {
      name:        name.trim(),
      kind,
      description: description.trim() || undefined,
      priceText:   priceText.trim() || undefined,
      options,
      active,
    };
    start(async () => {
      const r = isNew
        ? await createOffering(payload, targetOrgId)
        : await updateOffering({ ...payload, id: offering!.id }, targetOrgId);
      if (r.error) { setError(r.error); return; }
      setSaved(true);
      onSaved();
      if (isNew) onCancelDraft?.(); // clear the draft form; refreshed list shows it
      else setTimeout(() => setSaved(false), 2500);
    });
  }

  function handleDelete() {
    if (!offering) return;
    if (!confirm(`Remove "${offering.name}" from your catalog?`)) return;
    setError(null);
    start(async () => {
      const r = await deleteOffering({ id: offering.id }, targetOrgId);
      if (r.error) { setError(r.error); return; }
      onSaved();
    });
  }

  return (
    <Card className={`space-y-4 ${offering && !offering.active ? "opacity-70" : ""}`}>
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_160px] gap-3">
        <FormField label="Name" required>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. 3kW Rooftop Solar Pack"
            maxLength={120}
          />
        </FormField>
        <FormField label="Type">
          <Select value={kind} onChange={(e) => setKind(e.target.value)}>
            {OFFERING_KINDS.map((k) => (
              <option key={k} value={k}>{KIND_LABELS[k]}</option>
            ))}
          </Select>
        </FormField>
      </div>

      <FormField label="Description" hint="What it is, who it's for — helps the AI describe it to leads.">
        <Textarea
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="e.g. Complete grid-tied solar system for a 2-3 BHK home, including installation."
          maxLength={1000}
        />
      </FormField>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <FormField
          label="Price (optional)"
          hint="Exactly as you want leads to hear it. The AI never invents prices — it only repeats this."
        >
          <Input
            value={priceText}
            onChange={(e) => setPriceText(e.target.value)}
            placeholder="e.g. ₹1.8L onwards, ₹999/mo"
            maxLength={120}
          />
        </FormField>
        <FormField label="Variants / options" hint="One per line — e.g. sizes, durations, tiers.">
          <Textarea
            rows={2}
            value={optionsText}
            onChange={(e) => setOptionsText(e.target.value)}
            placeholder={"Monocrystalline\nPolycrystalline"}
          />
        </FormField>
      </div>

      <Toggle
        checked={active}
        onChange={setActive}
        label="Active"
        hint="Inactive offerings are kept but hidden from the AI."
      />

      <div className="flex items-center gap-3 flex-wrap">
        <Button variant="primary" onClick={handleSave} loading={isPending} disabled={!name.trim()}>
          {saved ? "Saved ✓" : isNew ? "Add offering" : "Save changes"}
        </Button>
        {isNew
          ? onCancelDraft && (
              <Button variant="ghost" size="sm" onClick={onCancelDraft} disabled={isPending}>Cancel</Button>
            )
          : (
            <button
              type="button"
              onClick={handleDelete}
              disabled={isPending}
              className="px-2.5 py-1.5 text-xs font-bold text-hot bg-red-50 hover:bg-red-100 rounded-md transition-colors disabled:opacity-50"
            >
              Remove
            </button>
          )}
        {error && <p className="text-sm text-hot">{error}</p>}
      </div>
    </Card>
  );
}

export function OfferingsEditor({
  offerings,
  targetOrgId,
}: {
  offerings: Offering[];
  /** Set when an agency is editing one of ITS client businesses. */
  targetOrgId?: string;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);

  // After any create/update/delete the server action revalidates the path;
  // router.refresh() re-pulls the server component so the list stays in sync.
  const refresh = () => router.refresh();

  return (
    <div className="space-y-4">
      {offerings.length === 0 && !adding && (
        <Card>
          <EmptyState
            icon="🗂️"
            title="No offerings yet"
            description="Add what your business sells so the AI can answer leads accurately."
            action={<Button variant="primary" onClick={() => setAdding(true)}>+ Add your first offering</Button>}
          />
        </Card>
      )}

      {offerings.map((o) => (
        <OfferingCard key={o.id} offering={o} onSaved={refresh} targetOrgId={targetOrgId} />
      ))}

      {adding && (
        <OfferingCard onSaved={refresh} onCancelDraft={() => setAdding(false)} targetOrgId={targetOrgId} />
      )}

      {(offerings.length > 0 || adding) && !adding && (
        <Button variant="secondary" onClick={() => setAdding(true)}>+ Add offering</Button>
      )}
    </div>
  );
}
