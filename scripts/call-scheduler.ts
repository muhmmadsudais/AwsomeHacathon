/**
 * Background worker that dispatches due automatic borrower calls.
 * Runs as a separate Docker Compose service so scheduling survives
 * Next.js restarts and does not depend on a browser being open.
 *
 * Duplicate prevention: PostgreSQL FOR UPDATE SKIP LOCKED + autoCallInFlight.
 * Failure handling: nextScheduledCallAt advances on every attempt (no tight retry loop).
 */

import { initiateScheduledBorrowerCall } from "../src/lib/calls";
import {
  advanceAutoCallSchedule,
  claimNextDueBorrower,
  releaseClaimWithoutCalling,
} from "../src/lib/scheduling";
import { prisma } from "../src/lib/db";

const DEFAULT_INTERVAL_MS = 60_000;
const MAX_PER_TICK = 5;

function intervalMs() {
  const raw = Number(process.env.SCHEDULER_POLL_INTERVAL_MS || DEFAULT_INTERVAL_MS);
  if (!Number.isFinite(raw) || raw < 5_000) return DEFAULT_INTERVAL_MS;
  return Math.floor(raw);
}

async function processOneDueBorrower() {
  const claimed = await claimNextDueBorrower();
  if (!claimed) return false;

  console.info("Auto-call claimed", {
    borrowerId: claimed.id,
    userId: claimed.userId,
    name: claimed.name,
    frequencyDays: claimed.autoCallFrequencyDays,
  });

  try {
    const result = await initiateScheduledBorrowerCall(
      claimed.userId,
      claimed.id,
    );

    if ("error" in result && result.error) {
      console.warn("Auto-call dispatch failed (schedule advanced)", {
        borrowerId: claimed.id,
        callId: result.call.id,
        message: result.error,
      });
    } else {
      console.info("Auto-call dispatched", {
        borrowerId: claimed.id,
        callId: result.call.id,
        mode: result.mode,
        status: result.call.status,
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    // Eligibility / in-progress conflicts: advance so we do not spin.
    if (
      message.includes("not eligible") ||
      message.includes("in-progress") ||
      message.includes("completed repayment") ||
      message.includes("no outstanding")
    ) {
      await releaseClaimWithoutCalling(claimed.id, message);
    } else {
      console.error("Auto-call unexpected error", {
        borrowerId: claimed.id,
        message,
      });
      await advanceAutoCallSchedule(claimed.id);
    }
  }

  return true;
}

async function tick() {
  let processed = 0;
  while (processed < MAX_PER_TICK) {
    const did = await processOneDueBorrower();
    if (!did) break;
    processed += 1;
  }
  if (processed > 0) {
    console.info("Scheduler tick complete", { processed });
  }
}

async function main() {
  const ms = intervalMs();
  console.info("Call scheduler starting", {
    pollIntervalMs: ms,
    mode: process.env.CALL_PROVIDER_MODE || "demo",
  });

  // Run immediately, then on interval.
  for (;;) {
    try {
      await tick();
    } catch (error) {
      console.error(
        "Scheduler tick failed",
        error instanceof Error ? error.message : error,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, ms));
  }
}

main().catch(async (error) => {
  console.error("Scheduler crashed", error);
  await prisma.$disconnect();
  process.exit(1);
});
