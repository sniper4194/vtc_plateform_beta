-- CliCab Shield : accusés de réception des offres et des missions.
-- AlterTable
ALTER TABLE "DispatchOffer" ADD COLUMN     "seenAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Ride" ADD COLUMN     "driverAckAt" TIMESTAMP(3);

