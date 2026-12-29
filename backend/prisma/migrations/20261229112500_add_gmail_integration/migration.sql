-- Replace the unscoped thread index with an organisation-scoped lookup.
DROP INDEX "Communication_threadId_idx";

ALTER TABLE "Communication"
  ADD COLUMN "fromAddress" TEXT,
  ADD COLUMN "toAddress" TEXT;

CREATE TABLE "GmailConnection" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "emailAddress" TEXT,
  "encryptedAccessToken" TEXT NOT NULL,
  "encryptedRefreshToken" TEXT NOT NULL,
  "accessTokenExpiresAt" TIMESTAMP(3),
  "scope" TEXT,
  "historyId" TEXT,
  "lastSyncedAt" TIMESTAMP(3),
  "lastSyncError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "GmailConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GmailConnection_organizationId_key"
  ON "GmailConnection"("organizationId");

CREATE INDEX "GmailConnection_organizationId_lastSyncedAt_idx"
  ON "GmailConnection"("organizationId", "lastSyncedAt");

CREATE INDEX "Communication_organizationId_channel_createdAt_idx"
  ON "Communication"("organizationId", "channel", "createdAt");

CREATE INDEX "Communication_organizationId_threadId_idx"
  ON "Communication"("organizationId", "threadId");

CREATE UNIQUE INDEX "Communication_organizationId_provider_providerMessageId_key"
  ON "Communication"("organizationId", "provider", "providerMessageId");

ALTER TABLE "GmailConnection"
  ADD CONSTRAINT "GmailConnection_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
