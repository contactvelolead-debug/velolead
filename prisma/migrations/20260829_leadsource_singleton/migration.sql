-- One lead source per org, for the types where a second one is always a mistake.
--
-- WHY
-- enableEmailInbox, enableGoogleAds and saveIndiaMartKey all read with findFirst
-- and then create if nothing came back. Two requests interleaving between those
-- two statements — an impatient double-click is enough — leave the org with two
-- rows for the same source. Nothing then breaks loudly: attribution picks one with
-- findFirst, the sources page lists both, and an agency managing many clients gets
-- a list it cannot trust.
--
-- WHY PARTIAL
-- META is deliberately NOT included. A single org can connect SEVERAL Facebook
-- pages, and connectPage keys its lookup on config->>'pageId', so multiple META
-- rows per org are correct. SIMULATED is excluded for the same reason — test
-- fixtures create them freely. A blanket (orgId, type) unique would break both.
--
-- WHY AN INDEX AND NOT A PRISMA @@unique
-- Prisma's schema cannot express a partial unique index, so this lives in SQL and
-- the application catches P2002 and updates the existing row instead. The database
-- is the thing that actually guarantees it; the catch just makes the guarantee
-- pleasant rather than an error page.
--
-- SAFE TO APPLY: verified zero existing duplicates before writing this.
CREATE UNIQUE INDEX IF NOT EXISTS "LeadSource_orgId_type_singleton_key"
  ON "LeadSource" ("orgId", "type")
  WHERE "type" IN ('WEBSITE_FORM', 'INDIAMART', 'EMAIL_INBOX', 'GOOGLE_ADS');
