-- CreateEnum
CREATE TYPE "InvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED');

-- AlterEnum: EventType — add LIMIT_REACHED
-- (new enum values can't be used in the same tx in PG < 12; run outside a tx)
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'LIMIT_REACHED';

-- CreateTable: Invitation
CREATE TABLE "Invitation" (
    "id"         TEXT NOT NULL,
    "orgId"      TEXT NOT NULL,
    "email"      TEXT NOT NULL,
    "role"       "UserRole" NOT NULL DEFAULT 'SALESPERSON',
    "status"     "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "token"      TEXT NOT NULL,
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),
    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_token_key" ON "Invitation"("token");
CREATE INDEX "Invitation_orgId_idx" ON "Invitation"("orgId");
CREATE INDEX "Invitation_email_status_idx" ON "Invitation"("email", "status");
CREATE UNIQUE INDEX "Invitation_orgId_email_key" ON "Invitation"("orgId", "email");

-- AddForeignKey
ALTER TABLE "Invitation"
    ADD CONSTRAINT "Invitation_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
