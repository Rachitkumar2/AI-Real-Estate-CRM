ALTER TABLE "Lead" ADD COLUMN "consentCall" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Lead" ALTER COLUMN "consentWhatsApp" SET DEFAULT false;
ALTER TABLE "Lead" ALTER COLUMN "consentSms" SET DEFAULT false;
ALTER TABLE "Lead" ALTER COLUMN "consentEmail" SET DEFAULT false;

CREATE TYPE "SiteVisitReminderStatus" AS ENUM (
  'PENDING', 'PROCESSING', 'SENT', 'DELIVERED', 'FAILED', 'BLOCKED', 'CANCELLED'
);

CREATE TABLE "SiteVisitReminder" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "siteVisitId" TEXT NOT NULL,
  "scheduledAt" TIMESTAMP(3) NOT NULL,
  "sendAt" TIMESTAMP(3) NOT NULL,
  "channel" "CommunicationChannel" NOT NULL,
  "status" "SiteVisitReminderStatus" NOT NULL DEFAULT 'PENDING',
  "provider" TEXT,
  "providerMessageId" TEXT,
  "failureReason" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "attemptedAt" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SiteVisitReminder_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ConsentHistory" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "channel" "CommunicationChannel" NOT NULL,
  "allowed" BOOLEAN NOT NULL,
  "changedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConsentHistory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SiteVisitReminder_siteVisitId_scheduledAt_key"
  ON "SiteVisitReminder"("siteVisitId", "scheduledAt");
CREATE INDEX "SiteVisitReminder_organizationId_status_sendAt_idx"
  ON "SiteVisitReminder"("organizationId", "status", "sendAt");
CREATE INDEX "SiteVisitReminder_provider_providerMessageId_idx"
  ON "SiteVisitReminder"("provider", "providerMessageId");
CREATE INDEX "ConsentHistory_organizationId_leadId_createdAt_idx"
  ON "ConsentHistory"("organizationId", "leadId", "createdAt");

ALTER TABLE "SiteVisitReminder" ADD CONSTRAINT "SiteVisitReminder_siteVisitId_fkey"
  FOREIGN KEY ("siteVisitId") REFERENCES "SiteVisit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SiteVisitReminder" ADD CONSTRAINT "SiteVisitReminder_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConsentHistory" ADD CONSTRAINT "ConsentHistory_leadId_fkey"
  FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
