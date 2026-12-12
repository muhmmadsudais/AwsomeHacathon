-- AlterTable
ALTER TABLE "Borrower" ADD COLUMN     "autoCallEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Borrower" ADD COLUMN     "autoCallFrequencyDays" INTEGER;
ALTER TABLE "Borrower" ADD COLUMN     "nextScheduledCallAt" TIMESTAMP(3);
ALTER TABLE "Borrower" ADD COLUMN     "autoCallInFlight" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Borrower" ADD COLUMN     "lastAutoCallClaimedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Borrower_autoCallEnabled_nextScheduledCallAt_autoCallInFlig_idx" ON "Borrower"("autoCallEnabled", "nextScheduledCallAt", "autoCallInFlight");
