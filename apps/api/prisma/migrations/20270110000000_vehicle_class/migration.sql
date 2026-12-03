-- Classement automatique des véhicules (vehicle-class.ts).
CREATE TYPE "VehicleClassStatus" AS ENUM ('AUTO', 'REVIEW', 'CONFIRMED');
ALTER TABLE "Vehicle" ADD COLUMN "classCode" TEXT,
  ADD COLUMN "classStatus" "VehicleClassStatus" NOT NULL DEFAULT 'CONFIRMED',
  ADD COLUMN "classReasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "classBy" TEXT,
  ADD COLUMN "classAt" TIMESTAMP(3);
CREATE TABLE "VehicleModelRule" (
  "id" TEXT NOT NULL,
  "make" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleModelRule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VehicleModelRule_make_model_key" ON "VehicleModelRule"("make", "model");
