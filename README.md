# Velolead

AI-powered lead response system. Responds to inbound leads within 60 seconds, qualifies them with Claude, and alerts your sales team.

## Quick start

```bash
pnpm install
cp .env.example .env.local   # fill in your secrets
pnpm db:push
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

## Architecture

```
Lead Source (Meta / Webhook / Simulated)
  → POST /api/webhooks/*
  → ingestLead.ts  (validate, persist, enqueue)
  → pg-boss queue
  → worker/index.ts
      → handleNewLead.ts   (respond within 60s)
      → qualifyLead.ts     (AI conversation)
      → alertSalesperson.ts
```
