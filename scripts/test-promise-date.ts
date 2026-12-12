import assert from "node:assert/strict";
import {
  addKarachiDays,
  extractPromisedRepaymentDate,
  karachiDate,
} from "../src/lib/promise-date";
import { hashPassword } from "../src/lib/auth";
import { applySessionToCall } from "../src/lib/calls";
import { prisma } from "../src/lib/db";

function ymd(date: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

async function main() {
  const ref = karachiDate(2026, 12, 12); // Sat Dec 12, 2026 PK

  console.log("1) Relative promises");
  const tomorrow = extractPromisedRepaymentDate({
    referenceAt: ref,
    borrowerUtterances: ["I will pay tomorrow."],
  });
  assert.equal(ymd(tomorrow!.date), ymd(addKarachiDays(ref, 1)));

  const three = extractPromisedRepaymentDate({
    referenceAt: ref,
    borrowerUtterances: ["I will pay the amount in three days."],
  });
  assert.equal(ymd(three!.date), ymd(addKarachiDays(ref, 3)));

  const week = extractPromisedRepaymentDate({
    referenceAt: ref,
    borrowerUtterances: ["I will pay next week."],
  });
  assert.equal(ymd(week!.date), ymd(addKarachiDays(ref, 7)));

  console.log("2) Absolute calendar date");
  const absolute = extractPromisedRepaymentDate({
    referenceAt: ref,
    borrowerUtterances: ["I will pay on December 20."],
  });
  assert.equal(ymd(absolute!.date), "2026-12-20");

  console.log("3) Vague / no promise");
  assert.equal(
    extractPromisedRepaymentDate({
      referenceAt: ref,
      borrowerUtterances: ["I'll try next week."],
    }),
    null,
  );
  assert.equal(
    extractPromisedRepaymentDate({
      referenceAt: ref,
      borrowerUtterances: ["Maybe soon."],
    }),
    null,
  );
  assert.equal(
    extractPromisedRepaymentDate({
      referenceAt: ref,
      borrowerUtterances: ["Hello, who is this?"],
    }),
    null,
  );

  console.log("4) Webhook apply updates expectedRepaymentDate once (idempotent)");
  const email = `promise-${Date.now()}@example.com`;
  const user = await prisma.user.create({
    data: {
      name: "Promise Tester",
      email,
      passwordHash: await hashPassword("password123"),
    },
  });
  const borrower = await prisma.borrower.create({
    data: {
      userId: user.id,
      name: "Ahmed",
      phoneNumber: "+923001112233",
      amountBorrowed: 10000,
      outstandingAmount: 10000,
      expectedRepaymentDate: karachiDate(2026, 11, 1),
    },
  });
  const providerCallId = `session_promise_${Date.now()}`;
  await prisma.call.create({
    data: {
      borrowerId: borrower.id,
      providerCallId,
      status: "DISPATCHED",
      isDemo: false,
      startedAt: ref,
    },
  });

  const detail = {
    state: "completed" as const,
    connected: true,
    endedAt: ref.toISOString(),
    durationSec: 80,
    transcript: [
      { speaker: "agent", text: "کب ادا کر سکیں گے؟", atSec: 10 },
      {
        speaker: "caller",
        text: "I will pay the amount in three days.",
        atSec: 20,
      },
    ],
    summary: {
      headline: "Borrower promised payment in three days",
      bullets: ["Confirmed identity"],
    },
  };

  await applySessionToCall(providerCallId, detail);
  const after1 = await prisma.borrower.findUniqueOrThrow({
    where: { id: borrower.id },
  });
  assert.equal(ymd(after1.expectedRepaymentDate!), ymd(addKarachiDays(ref, 3)));
  assert.equal(ymd(after1.nextFollowUpAt!), ymd(addKarachiDays(ref, 3)));

  // Tamper expected date then re-apply — must not change (idempotent).
  await prisma.borrower.update({
    where: { id: borrower.id },
    data: { expectedRepaymentDate: karachiDate(2027, 1, 1) },
  });
  await applySessionToCall(providerCallId, detail);
  const after2 = await prisma.borrower.findUniqueOrThrow({
    where: { id: borrower.id },
  });
  assert.equal(ymd(after2.expectedRepaymentDate!), "2027-01-01");

  const call = await prisma.call.findUniqueOrThrow({
    where: { providerCallId },
  });
  assert.ok(call.promisedPaymentDate);

  await prisma.call.delete({ where: { id: call.id } });
  await prisma.borrower.delete({ where: { id: borrower.id } });
  await prisma.user.delete({ where: { id: user.id } });

  console.log("All promise-date tests passed.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
