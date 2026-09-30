# Paste this into a fresh Claude Code tab

Build a lead-detail view for an agency's client, with a reply box.

## Why this is needed (do not skip — it shapes the design)

An agency manages client businesses. Today it can see a client's **list** of
leads and nothing more: there is no `[leadId]` route under
`src/app/(dashboard)/agency/client/[orgId]/`, so the conversation cannot be
opened. And a client org is created with **no users at all** (see
`src/app/api/agency/clients/route.ts`), so nobody can sign in as the client
either. The result is that **nobody on earth can read what the AI said to that
client's lead.**

That is the second question every agency asks after "what if your AI makes a
mistake?" — "so can I see what it said?" — and the answer has to stop being no.

## What to build

On `/agency/client/[orgId]/leads`, make each lead row open a detail page at
`/agency/client/[orgId]/leads/[leadId]` showing:

1. The lead's details — name, phone, source, score, status, when it arrived,
   first-response time
2. **The full conversation**, both directions, oldest first
3. A box to **send a WhatsApp message as that client**
4. Controls to change the lead's **status** (won / lost / etc.)

## Where everything already is

**Copy the existing single-org page — do not invent a new design.**
`src/app/(dashboard)/leads/[leadId]/page.tsx` is the same screen for an org's
own leads. Read it first. It uses `ChatBubble`, `Badge`, `Card`,
`ContactIssueNotice` from `@/components/ui`, plus `ComposeBox` and
`ReassignSelect` from its own folder.

**The conversation is in the database, not at WhatsApp.** Neither Meta Cloud API
nor Gupshup exposes message history — webhooks only deliver new messages, which
is why every message is persisted. Schema (`prisma/schema.prisma`):

- `Conversation` — one per lead, `leadId` is `@unique`, carries `orgId`
- `Message` — `conversationId`, `direction` (`INBOUND` / `OUTBOUND`), `body`,
  `channel`, `sentAt`, `metadata`

Both directions are written: inbound by `src/core/leads/saveReply.ts`, outbound
by `handleNewLead`, `qualifyLead`, `proposeAppointment`, `confirmAppointment`
and `processOwnerCommand`.

**Existing actions** in `src/app/(dashboard)/leads/[leadId]/actions.ts`:
`sendMessage(leadId, body)`, `updateLeadStatus(leadId, status)`,
`updateAssignee(...)`. All three currently call `requireOrg()` and act on the
caller's OWN org only.

## The rules this codebase enforces — breaking any of these is a bug

**Read `CLAUDE.md` first.** In particular:

1. **Tenant isolation.** Every query is scoped by `orgId`. Never let a URL
   parameter decide which org you act on.
   - Pages: `requireAgencyAccess(clientOrgId)` from `@/auth/requireAgencyAccess`
     proves the caller's org is type AGENCY and is that client's registered
     parent. The client layout already calls it; call it again in the page, the
     way `settings/page.tsx` does ("the layout guards the route, this guards the
     data").
   - Writes: `requireManagedOrg(targetOrgId)` from `@/auth/requireManagedOrg`.
     It returns the org you may act on — **use its return value, never the raw
     input id.** This is the single chokepoint every cross-org write uses.
2. **Extend, do not re-scaffold.** Thread a `targetOrgId?: string` parameter
   through the existing actions and components rather than copying them. Follow
   how `src/app/(dashboard)/settings/channels/actions.ts` and `TestChannel.tsx`
   already do exactly this.
3. **Comments explain WHY, not what.** Every non-obvious decision gets a comment
   saying what went wrong without it. Match the surrounding density.
4. **A lead is never dropped.** Nothing here may swallow a failure silently.

## Specific things that will bite you

- **`ComposeBox` takes only `{ leadId }`.** It needs `targetOrgId` threaded
  through to `sendMessage`, and `sendMessage` must switch from `requireOrg()` to
  `requireManagedOrg(targetOrgId)`. Same for `updateLeadStatus`.
- **`updateAssignee` / `ReassignSelect` are meaningless for a client org** — it
  has no users to assign to. Do not render them on this page. Do not "fix" them
  to show an empty list.
- **`sendMessage` enforces WhatsApp's 24-hour window** and refuses free-form
  sends outside it with a clear message. Keep that behaviour; do not weaken it.
  Read the existing implementation before changing anything.
- **`revalidatePath` must point at the agency path**
  (`/agency/client/${orgId}/leads/${leadId}`), not `/leads/...`. Look at how the
  other actions pick their path with the `managed` flag that `requireManagedOrg`
  returns.
- **Archived clients must stay unreachable.** `requireAgencyAccess` already
  applies the `ACTIVE_CLIENT` filter from `@/core/org/clientLifecycle`; do not
  bypass it with your own query.
- **Do not run any Prisma migration.** No schema change is needed. The database
  is baselined — see `GUIDE.md`; `prisma migrate deploy` and `db push` are
  forbidden in this repo.

## Tests

- Test files live in `tests/`. **`npm test` lists every file explicitly in
  `package.json`** — a new test file that is not added there never runs. Add it.
- `tests/clientSetup.test.ts` and `tests/clientLifecycle.test.ts` show the house
  style: assert the wiring, and explain in the file header what broke without it.
- Cover at least:
  - the detail page calls `requireAgencyAccess`
  - `sendMessage` and `updateLeadStatus` resolve their org through
    `requireManagedOrg`, and use its returned id rather than the input
  - a lead belonging to a **different** agency's client cannot be opened or
    replied to
  - the reassign control is absent from the agency page

## Definition of done

```
npx tsc --noEmit     # clean
npm test             # all pass, including the new file
npm run build        # clean
```

Then commit and push. Commit messages in this repo explain the problem and why
the fix is shaped that way — read `git log` for the tone. End the message with:

```
Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
```

## Work in small steps

Build it, explain what you built and how to test it, then stop and let me
confirm before the next step. If the request turns out to need a schema change
or a new dependency, pause and ask first.
