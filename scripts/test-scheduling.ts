/**
 * Integration checks for automatic call scheduling (demo mode).
 * Requires DATABASE_URL and a migrated database.
 */

import { hashPassword } from "../src/lib/auth";
import { initiateScheduledBorrowerCall } from "../src/lib/calls";
import { prisma } from "../src/lib/db";
import {
  claimNextDueBorrower,
  updateBorrowerSchedule,
} from "../src/lib/scheduling";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  const email = `scheduler-test-${Date.now()}@example.com`;
  const user = await prisma.user.create({
    data: {
      name: "Scheduler Test",
      email,
      passwordHash: await hashPassword("test-password-123"),
      settings: { create: { selectedLanguage: "en", businessName: "Test Co" } },
    },
  });

  const borrower = await prisma.borrower.create({
    data: {
      userId: user.id,
      name: "Test Borrower",
      phoneNumber: "+923001112233",
      amountBorrowed: 25000,
      outstandingAmount: 25000,
      currentStatus: "AWAITING_FIRST_CALL",
    },
  });

  console.log("1) Enable schedule (7 days)");
  const enabled = await updateBorrowerSchedule(user.id, borrower.id, {
    enabled: true,
    frequencyDays: 7,
  });
  assert(enabled.autoCallEnabled, "expected autoCallEnabled");
  assert(enabled.autoCallFrequencyDays === 7, "expected frequency 7");
  assert(enabled.nextScheduledCallAt, "expected nextScheduledCallAt");
  assert(
    enabled.nextScheduledCallAt!.getTime() > Date.now() + 6 * 24 * 3600 * 1000,
    "next call should be ~7 days out",
  );

  console.log("2) Disable schedule");
  const disabled = await updateBorrowerSchedule(user.id, borrower.id, {
    enabled: false,
  });
  assert(!disabled.autoCallEnabled, "expected disabled");
  assert(disabled.nextScheduledCallAt === null, "expected cleared next date");

  console.log("3) Re-enable and make due now");
  await updateBorrowerSchedule(user.id, borrower.id, {
    enabled: true,
    frequencyDays: 3,
  });
  await prisma.borrower.update({
    where: { id: borrower.id },
    data: { nextScheduledCallAt: new Date(Date.now() - 60_000) },
  });

  console.log("4) Claim should succeed once (duplicate prevention)");
  const first = await claimNextDueBorrower();
  assert(first?.id === borrower.id, "expected claim of test borrower");
  const second = await claimNextDueBorrower();
  assert(second === null, "second claim must be null while in-flight");

  console.log("5) Dispatch scheduled demo call");
  process.env.CALL_PROVIDER_MODE = "demo";
  const result = await initiateScheduledBorrowerCall(user.id, borrower.id);
  assert(result.mode === "demo", "expected demo mode");
  assert(result.call.status === "DEMO_COMPLETED", "expected demo completed");

  const after = await prisma.borrower.findUniqueOrThrow({
    where: { id: borrower.id },
  });
  assert(!after.autoCallInFlight, "in-flight should clear after dispatch");
  assert(after.nextScheduledCallAt, "next schedule should be set");
  assert(
    after.nextScheduledCallAt!.getTime() > Date.now(),
    "next schedule should be in the future (no tight retry)",
  );

  console.log("6) Blocked status must not be claimable");
  await prisma.borrower.update({
    where: { id: borrower.id },
    data: {
      currentStatus: "REPAYMENT_COMPLETED",
      outstandingAmount: 0,
      autoCallEnabled: true,
      autoCallInFlight: false,
      nextScheduledCallAt: new Date(Date.now() - 1000),
    },
  });
  const blocked = await claimNextDueBorrower();
  assert(blocked === null, "completed repayment must not be claimed");

  await prisma.call.deleteMany({ where: { borrowerId: borrower.id } });
  await prisma.borrower.delete({ where: { id: borrower.id } });
  await prisma.settings.deleteMany({ where: { userId: user.id } });
  await prisma.user.delete({ where: { id: user.id } });

  console.log("All scheduling tests passed.");
}

main()
  .catch(async (error) => {
    console.error("Scheduling tests failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
