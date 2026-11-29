-- File d'attente aux aéroports (une place par chauffeur, ordre d'arrivée).
-- CreateTable
CREATE TABLE "QueueEntry" (
    "driverId" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QueueEntry_pkey" PRIMARY KEY ("driverId")
);

-- CreateIndex
CREATE INDEX "QueueEntry_zone_joinedAt_idx" ON "QueueEntry"("zone", "joinedAt");

-- AddForeignKey
ALTER TABLE "QueueEntry" ADD CONSTRAINT "QueueEntry_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE CASCADE ON UPDATE CASCADE;

