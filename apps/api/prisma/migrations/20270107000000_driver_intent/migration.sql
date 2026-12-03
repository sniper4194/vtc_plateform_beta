-- HopCab Intent : préférences volontaires du chauffeur (effaçables, sans effet sur le dispatch).
-- CreateTable
CREATE TABLE "DriverIntent" (
    "driverId" TEXT NOT NULL,
    "startTime" TEXT,
    "endTime" TEXT,
    "endZone" TEXT,
    "kinds" TEXT[],
    "dailyTargetCents" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DriverIntent_pkey" PRIMARY KEY ("driverId")
);

-- AddForeignKey
ALTER TABLE "DriverIntent" ADD CONSTRAINT "DriverIntent_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE CASCADE ON UPDATE CASCADE;

