ALTER TYPE "LeadSource" ADD VALUE 'PUBLIC_ENQUIRY';

ALTER TABLE "Lead" ADD COLUMN "publicEnquiryKey" TEXT;

CREATE UNIQUE INDEX "Lead_publicEnquiryKey_key" ON "Lead"("publicEnquiryKey");
