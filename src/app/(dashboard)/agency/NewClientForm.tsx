"use client";

import { useState } from "react";
import { Input, Select, Button } from "@/components/ui";

export function NewClientForm() {
  const [name,     setName]     = useState("");
  const [language, setLanguage] = useState<"EN" | "HI" | "HINGLISH">("HINGLISH");
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setLoading(true); setError(null);
    try {
      const res = await fetch("/api/agency/clients", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ name: name.trim(), language }),
      });
      if (!res.ok) {
        // A 400 from this route carries a zod flatten() OBJECT, not a string, and
        // `new Error(object)` renders as "[object Object]" — which is what an
        // agency saw if the name ran past 100 characters. Only trust a string.
        const d = await res.json().catch(() => ({})) as { error?: unknown };
        throw new Error(
          typeof d.error === "string"
            ? d.error
            : "That client couldn't be added. Check the name and try again.",
        );
      }
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <div className="flex flex-col sm:flex-row gap-2">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Client business name"
          required
          // Matches the server's z.string().max(100) so the limit is felt while
          // typing rather than as a rejected submit.
          maxLength={100}
          className="flex-[2]"
        />
        <Select
          value={language}
          onChange={(e) => setLanguage(e.target.value as typeof language)}
          className="flex-1"
        >
          <option value="HINGLISH">Hinglish</option>
          <option value="HI">Hindi</option>
          <option value="EN">English</option>
        </Select>
        <Button type="submit" variant="primary" loading={loading}>Add</Button>
      </div>
      {error && <p className="text-xs text-hot">{error}</p>}
    </form>
  );
}
