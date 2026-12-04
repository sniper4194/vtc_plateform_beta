-- Règle de prix HopCab Trip : propositions de prix des chauffeurs (décision de l'utilisateur du 04/12/2026).
CREATE TABLE "RideBid" (
    "id" TEXT NOT NULL,
    "rideId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "accepted" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RideBid_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RideBid_rideId_driverId_idx" ON "RideBid"("rideId", "driverId");
ALTER TABLE "RideBid" ADD CONSTRAINT "RideBid_rideId_fkey" FOREIGN KEY ("rideId") REFERENCES "Ride"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RideBid" ADD CONSTRAINT "RideBid_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE CASCADE ON UPDATE CASCADE;
