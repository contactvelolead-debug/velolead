-- CreateTable: per-org WhatsApp opt-out / suppression list. Additive + idempotent.
-- A lead's phone is added here on STOP/unsubscribe; we never message it again.
CREATE TABLE IF NOT EXISTS "OptOut" (
    "id"        TEXT NOT NULL,
    "orgId"     TEXT NOT NULL,
    "phone"     TEXT NOT NULL,
    "reason"    TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OptOut_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "OptOut_orgId_phone_key" ON "OptOut"("orgId", "phone");
CREATE INDEX IF NOT EXISTS "OptOut_orgId_idx" ON "OptOut"("orgId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'OptOut_orgId_fkey'
    ) THEN
        ALTER TABLE "OptOut" ADD CONSTRAINT "OptOut_orgId_fkey"
            FOREIGN KEY ("orgId") REFERENCES "Organization"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;
