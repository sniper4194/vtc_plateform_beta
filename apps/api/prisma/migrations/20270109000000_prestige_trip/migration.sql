-- Catégorie Prestige et HopCab Trip (courses Booking.com réservées aux voitures haut de gamme).
-- AlterEnum
ALTER TYPE "VehicleCategory" ADD VALUE 'PRESTIGE';

-- AlterTable
ALTER TABLE "Partner" ADD COLUMN     "trip" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Ride" ADD COLUMN     "trip" BOOLEAN NOT NULL DEFAULT false;

