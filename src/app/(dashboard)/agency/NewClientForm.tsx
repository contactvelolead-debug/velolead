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
        const d = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(d.error ?? "Create failed");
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
