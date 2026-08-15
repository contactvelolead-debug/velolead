-- CreateTable
-- Per-org WhatsApp Cloud API credentials. Additive + idempotent so it is safe to
-- re-apply. accessTokenEnc holds the AES-256-GCM ciphertext only (never plaintext).
CREATE TABLE IF NOT EXISTS "WhatsAppAccount" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "phoneNumberId" TEXT NOT NULL,
    "wabaId" TEXT,
    "displayPhoneNumber" TEXT,
    "accessTokenEnc" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'cloud_api',
    "templates" JSONB,
    "templateLanguage" TEXT NOT NULL DEFAULT 'en',
    "status" TEXT NOT NULL DEFAULT 'connected',
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsAppAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "WhatsAppAccount_orgId_key" ON "WhatsAppAccount"("orgId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WhatsAppAccount_phoneNumberId_idx" ON "WhatsAppAccount"("phoneNumberId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'WhatsAppAccount_orgId_fkey'
    ) THEN
        ALTER TABLE "WhatsAppAccount" ADD CONSTRAINT "WhatsAppAccount_orgId_fkey"
            FOREIGN KEY ("orgId") REFERENCES "Organization"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;
