ALTER TABLE "Organization" ADD COLUMN "publicEnquirySlug" TEXT;

CREATE UNIQUE INDEX "Organization_publicEnquirySlug_key" ON "Organization"("publicEnquirySlug");
