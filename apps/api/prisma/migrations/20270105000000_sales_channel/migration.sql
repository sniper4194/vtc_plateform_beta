-- Canal B2C/B2B des donneurs d'ordre et contrats B2B versionnés (documents 02 et 03 du porteur de projet).
-- CreateEnum
CREATE TYPE "SalesChannel" AS ENUM ('B2C', 'B2B');

-- AlterTable
ALTER TABLE "Partner" ADD COLUMN     "channel" "SalesChannel" NOT NULL DEFAULT 'B2B';

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "channel" "SalesChannel" NOT NULL DEFAULT 'B2B',
ADD COLUMN     "commissionBps" INTEGER,
ADD COLUMN     "contractId" TEXT;

-- AlterTable
ALTER TABLE "Ride" ADD COLUMN     "channel" "SalesChannel" NOT NULL DEFAULT 'B2B',
ADD COLUMN     "commissionBps" INTEGER,
ADD COLUMN     "contractId" TEXT;

-- CreateTable
CREATE TABLE "PartnerContract" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "commissionRate" DECIMAL(5,4),
    "priceMultiplier" DECIMAL(5,4),
    "grid" JSONB NOT NULL DEFAULT '[]',
    "notes" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerContract_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PartnerContract_partnerId_validFrom_idx" ON "PartnerContract"("partnerId", "validFrom");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerContract_partnerId_version_key" ON "PartnerContract"("partnerId", "version");

-- AddForeignKey
ALTER TABLE "PartnerContract" ADD CONSTRAINT "PartnerContract_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

