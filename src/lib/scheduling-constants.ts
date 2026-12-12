/** Statuses that should never receive automatic follow-up calls. */
export const AUTO_CALL_BLOCKED_STATUS_VALUES = [
  "REPAYMENT_COMPLETED",
  "DISPUTED_AMOUNT",
  "ESCALATED_FOR_REVIEW",
] as const;

export const AUTO_CALL_PRESETS = [3, 5, 7, 10, 15, 30] as const;

export const MIN_AUTO_CALL_FREQUENCY_DAYS = 1;
export const MAX_AUTO_CALL_FREQUENCY_DAYS = 90;

/** Clear stuck in-flight claims after this window (crash / process kill). */
export const AUTO_CALL_IN_FLIGHT_STALE_MS = 30 * 60 * 1000;

export function isValidFrequencyDays(days: number) {
  return (
    Number.isInteger(days) &&
    days >= MIN_AUTO_CALL_FREQUENCY_DAYS &&
    days <= MAX_AUTO_CALL_FREQUENCY_DAYS
  );
}

export function addDays(from: Date, days: number) {
  const next = new Date(from);
  next.setTime(next.getTime() + days * 24 * 60 * 60 * 1000);
  return next;
}

export function computeNextScheduledCallAt(
  from: Date,
  frequencyDays: number,
  promisedOrFollowUp?: Date | null,
) {
  let next = addDays(from, frequencyDays);
  if (promisedOrFollowUp && promisedOrFollowUp > next) {
    next = promisedOrFollowUp;
  }
  return next;
}
