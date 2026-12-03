-- Évaluation des courses terminées (evaluation.ts).
CREATE TABLE "RideEvaluation" (
  "id" TEXT NOT NULL,
  "rideId" TEXT NOT NULL,
  "driverId" TEXT NOT NULL,
  "score" INTEGER NOT NULL,
  "grade" TEXT NOT NULL,
  "items" JSONB NOT NULL,
  "messagedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RideEvaluation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RideEvaluation_rideId_key" ON "RideEvaluation"("rideId");
CREATE INDEX "RideEvaluation_driverId_createdAt_idx" ON "RideEvaluation"("driverId", "createdAt");
ALTER TABLE "RideEvaluation" ADD CONSTRAINT "RideEvaluation_rideId_fkey" FOREIGN KEY ("rideId") REFERENCES "Ride"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RideEvaluation" ADD CONSTRAINT "RideEvaluation_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
