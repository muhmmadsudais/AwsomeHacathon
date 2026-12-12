import { BorrowerStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  AUTO_CALL_BLOCKED_STATUS_VALUES,
  AUTO_CALL_IN_FLIGHT_STALE_MS,
  computeNextScheduledCallAt,
  isValidFrequencyDays,
  MAX_AUTO_CALL_FREQUENCY_DAYS,
  MIN_AUTO_CALL_FREQUENCY_DAYS,
} from "@/lib/scheduling-constants";

export {
  AUTO_CALL_PRESETS,
  AUTO_CALL_IN_FLIGHT_STALE_MS,
  MAX_AUTO_CALL_FREQUENCY_DAYS,
  MIN_AUTO_CALL_FREQUENCY_DAYS,
  addDays,
  computeNextScheduledCallAt,
  isValidFrequencyDays,
} from "@/lib/scheduling-constants";

export const AUTO_CALL_BLOCKED_STATUSES =
  AUTO_CALL_BLOCKED_STATUS_VALUES as unknown as BorrowerStatus[];

export function borrowerEligibleForAutoCall(borrower: {
  deletedAt: Date | null;
  autoCallEnabled: boolean;
  autoCallFrequencyDays: number | null;
  outstandingAmount: Prisma.Decimal | number | string;
  currentStatus: BorrowerStatus;
  nextFollowUpAt?: Date | null;
  now?: Date;
}) {
  if (borrower.deletedAt) return false;
  if (!borrower.autoCallEnabled) return false;
  if (!borrower.autoCallFrequencyDays || borrower.autoCallFrequencyDays < 1) {
    return false;
  }
  if (Number(borrower.outstandingAmount) <= 0) return false;
  if (AUTO_CALL_BLOCKED_STATUSES.includes(borrower.currentStatus)) return false;

  const now = borrower.now ?? new Date();
  if (borrower.nextFollowUpAt && borrower.nextFollowUpAt > now) {
    return false;
  }
  return true;
}

export type ScheduleUpdateInput = {
  enabled: boolean;
  frequencyDays?: number | null;
};

/**
 * Persist schedule settings for a borrower owned by userId.
 * When enabling, sets nextScheduledCallAt from now + frequency (or keeps a future date).
 */
export async function updateBorrowerSchedule(
  userId: string,
  borrowerId: string,
  input: ScheduleUpdateInput,
) {
  const existing = await prisma.borrower.findFirst({
    where: { id: borrowerId, userId, deletedAt: null },
  });
  if (!existing) {
    throw new Error("Borrower not found");
  }

  if (!input.enabled) {
    return prisma.borrower.update({
      where: { id: borrowerId },
      data: {
        autoCallEnabled: false,
        autoCallInFlight: false,
        // Keep frequency so re-enabling remembers the last choice; clear next run.
        nextScheduledCallAt: null,
      },
    });
  }

  const frequencyDays =
    input.frequencyDays ?? existing.autoCallFrequencyDays ?? 7;
  if (!isValidFrequencyDays(frequencyDays)) {
    throw new Error(
      `Frequency must be between ${MIN_AUTO_CALL_FREQUENCY_DAYS} and ${MAX_AUTO_CALL_FREQUENCY_DAYS} days`,
    );
  }

  const now = new Date();
  let nextScheduledCallAt =
    existing.nextScheduledCallAt &&
    existing.autoCallEnabled &&
    existing.autoCallFrequencyDays === frequencyDays &&
    existing.nextScheduledCallAt > now
      ? existing.nextScheduledCallAt
      : computeNextScheduledCallAt(now, frequencyDays, existing.nextFollowUpAt);

  if (existing.nextFollowUpAt && existing.nextFollowUpAt > nextScheduledCallAt) {
    nextScheduledCallAt = existing.nextFollowUpAt;
  }

  return prisma.borrower.update({
    where: { id: borrowerId },
    data: {
      autoCallEnabled: true,
      autoCallFrequencyDays: frequencyDays,
      nextScheduledCallAt,
      autoCallInFlight: false,
    },
  });
}

/**
 * After a call is dispatched (manual or automatic), advance the next automatic
 * attempt so a failure cannot cause rapid re-dials.
 */
export async function advanceAutoCallSchedule(
  borrowerId: string,
  from: Date = new Date(),
  promisedPaymentDate?: Date | null,
) {
  const borrower = await prisma.borrower.findUnique({
    where: { id: borrowerId },
  });
  if (!borrower?.autoCallEnabled || !borrower.autoCallFrequencyDays) {
    return null;
  }

  if (
    AUTO_CALL_BLOCKED_STATUSES.includes(borrower.currentStatus) ||
    Number(borrower.outstandingAmount) <= 0
  ) {
    return prisma.borrower.update({
      where: { id: borrowerId },
      data: {
        autoCallEnabled: false,
        nextScheduledCallAt: null,
        autoCallInFlight: false,
      },
    });
  }

  const followUp =
    promisedPaymentDate && promisedPaymentDate > from
      ? promisedPaymentDate
      : borrower.nextFollowUpAt && borrower.nextFollowUpAt > from
        ? borrower.nextFollowUpAt
        : null;

  return prisma.borrower.update({
    where: { id: borrowerId },
    data: {
      nextScheduledCallAt: computeNextScheduledCallAt(
        from,
        borrower.autoCallFrequencyDays,
        followUp,
      ),
      autoCallInFlight: false,
    },
  });
}

export type ClaimedBorrower = {
  id: string;
  userId: string;
  name: string;
  autoCallFrequencyDays: number | null;
};

/**
 * Atomically claim one due borrower for automatic calling using
 * FOR UPDATE SKIP LOCKED so multiple scheduler replicas cannot double-dial.
 */
export async function claimNextDueBorrower(
  now = new Date(),
): Promise<ClaimedBorrower | null> {
  const staleBefore = new Date(now.getTime() - AUTO_CALL_IN_FLIGHT_STALE_MS);

  // Clear abandoned in-flight flags from crashed workers.
  await prisma.borrower.updateMany({
    where: {
      autoCallInFlight: true,
      OR: [
        { lastAutoCallClaimedAt: null },
        { lastAutoCallClaimedAt: { lt: staleBefore } },
      ],
    },
    data: { autoCallInFlight: false },
  });

  const rows = await prisma.$queryRaw<ClaimedBorrower[]>`
    UPDATE "Borrower" AS b
    SET
      "autoCallInFlight" = true,
      "lastAutoCallClaimedAt" = ${now},
      "updatedAt" = ${now}
    WHERE b.id = (
      SELECT id
      FROM "Borrower"
      WHERE "autoCallEnabled" = true
        AND "deletedAt" IS NULL
        AND "autoCallInFlight" = false
        AND "nextScheduledCallAt" IS NOT NULL
        AND "nextScheduledCallAt" <= ${now}
        AND "outstandingAmount" > 0
        AND "autoCallFrequencyDays" IS NOT NULL
        AND "autoCallFrequencyDays" >= 1
        AND "currentStatus"::text NOT IN (
          'REPAYMENT_COMPLETED',
          'DISPUTED_AMOUNT',
          'ESCALATED_FOR_REVIEW'
        )
        AND ("nextFollowUpAt" IS NULL OR "nextFollowUpAt" <= ${now})
      ORDER BY "nextScheduledCallAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING b.id, b."userId", b.name, b."autoCallFrequencyDays"
  `;

  return rows[0] ?? null;
}

export async function releaseClaimWithoutCalling(
  borrowerId: string,
  reason: string,
) {
  console.warn("Releasing auto-call claim without dialing", {
    borrowerId,
    reason,
  });
  await advanceAutoCallSchedule(borrowerId);
}
