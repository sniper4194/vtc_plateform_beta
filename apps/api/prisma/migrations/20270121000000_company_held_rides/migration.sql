-- Gérant de flotte : une société prend une course puis choisit le chauffeur.
ALTER TABLE "Ride" ADD COLUMN "heldByCompanyId" TEXT, ADD COLUMN "heldAt" TIMESTAMP(3), ADD COLUMN "heldPriceCents" INTEGER;
ALTER TABLE "Ride" ADD CONSTRAINT "Ride_heldByCompanyId_fkey" FOREIGN KEY ("heldByCompanyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Ride_heldByCompanyId_idx" ON "Ride"("heldByCompanyId");

-- Propositions de prix HopCab Trip faites par une société.
ALTER TABLE "RideBid" ALTER COLUMN "driverId" DROP NOT NULL, ADD COLUMN "companyId" TEXT;
ALTER TABLE "RideBid" ADD CONSTRAINT "RideBid_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "RideBid_rideId_companyId_idx" ON "RideBid"("rideId", "companyId");
ALTER TABLE "RideBid" ADD CONSTRAINT "RideBid_one_author" CHECK (("driverId" IS NULL) <> ("companyId" IS NULL));
