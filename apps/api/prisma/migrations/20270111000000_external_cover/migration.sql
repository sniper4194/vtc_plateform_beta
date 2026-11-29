-- Secours externe (Uber, Bolt, taxi…) et pénalité « mission abandonnée ».
ALTER TYPE "PenaltyKind" ADD VALUE 'ABANDONED';
CREATE TABLE "ExternalCover" (
  "id" TEXT NOT NULL,
  "rideId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "costCents" INTEGER NOT NULL,
  "originalNetCents" INTEGER NOT NULL,
  "surchargeCents" INTEGER NOT NULL,
  "faultDriverId" TEXT,
  "penaltyId" TEXT,
  "scaleCents" INTEGER,
  "note" TEXT,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExternalCover_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExternalCover_rideId_key" ON "ExternalCover"("rideId");
CREATE INDEX "ExternalCover_createdAt_idx" ON "ExternalCover"("createdAt");
ALTER TABLE "ExternalCover" ADD CONSTRAINT "ExternalCover_rideId_fkey" FOREIGN KEY ("rideId") REFERENCES "Ride"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
