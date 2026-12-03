-- Recette hebdomadaire par bénéficiaire (société ou chauffeur indépendant), autofacturation.
-- DropForeignKey
ALTER TABLE "DriverPaymentAccount" DROP CONSTRAINT "DriverPaymentAccount_driverId_fkey";

-- DropForeignKey
ALTER TABLE "Payout" DROP CONSTRAINT "Payout_driverId_fkey";

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "billingAddress" JSONB,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "selfBillingMandateAt" TIMESTAMP(3),
ADD COLUMN     "selfBillingMandateBy" TEXT;

-- AlterTable
ALTER TABLE "Driver" ADD COLUMN     "billingAddress" JSONB,
ADD COLUMN     "selfBillingMandateAt" TIMESTAMP(3),
ADD COLUMN     "selfBillingMandateBy" TEXT;

-- AlterTable
ALTER TABLE "DriverPaymentAccount" ADD COLUMN     "companyId" TEXT,
ALTER COLUMN "driverId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "companyId" TEXT,
ALTER COLUMN "driverId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "SelfBillingInvoice" (
    "id" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "companyId" TEXT,
    "driverId" TEXT,
    "number" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "supplier" JSONB NOT NULL,
    "lines" JSONB NOT NULL,
    "deductions" JSONB NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "sentAt" TIMESTAMP(3),
    "sentBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SelfBillingInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SelfBillingInvoice_payoutId_key" ON "SelfBillingInvoice"("payoutId");

-- CreateIndex
CREATE UNIQUE INDEX "SelfBillingInvoice_number_key" ON "SelfBillingInvoice"("number");

-- CreateIndex
CREATE UNIQUE INDEX "DriverPaymentAccount_companyId_provider_key" ON "DriverPaymentAccount"("companyId", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "Payout_batchId_companyId_key" ON "Payout"("batchId", "companyId");

-- AddForeignKey
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriverPaymentAccount" ADD CONSTRAINT "DriverPaymentAccount_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriverPaymentAccount" ADD CONSTRAINT "DriverPaymentAccount_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfBillingInvoice" ADD CONSTRAINT "SelfBillingInvoice_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "Payout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfBillingInvoice" ADD CONSTRAINT "SelfBillingInvoice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfBillingInvoice" ADD CONSTRAINT "SelfBillingInvoice_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE SET NULL ON UPDATE CASCADE;

