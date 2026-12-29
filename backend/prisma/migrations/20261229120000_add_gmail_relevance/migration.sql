CREATE TYPE "GmailRelevance" AS ENUM ('RELEVANT', 'IRRELEVANT', 'AMBIGUOUS');

ALTER TABLE "Communication" ADD COLUMN "gmailRelevance" "GmailRelevance";

CREATE INDEX "Communication_organizationId_provider_gmailRelevance_idx"
  ON "Communication"("organizationId", "provider", "gmailRelevance");
