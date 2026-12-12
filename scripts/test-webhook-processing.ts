/**
 * Verifies webhook signature helpers and applySessionToCall mapping
 * using a representative Uplift call.completed / session detail payload.
 */

import crypto from "node:crypto";
import { hashPassword } from "../src/lib/auth";
import { applySessionToCall } from "../src/lib/calls";
import { prisma } from "../src/lib/db";
import { verifyWebhookSignature, type UpliftSessionDetail } from "../src/lib/uplift";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function sign(rawBody: string, secret: string, t = Math.floor(Date.now() / 1000)) {
  const v1 = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

async function main() {
  const secret = "test-webhook-secret";
  const rawBody = JSON.stringify({
    schemaVersion: "upliftai.call.v1",
    eventType: "call.completed",
    eventId: `test-event-${Date.now()}`,
    data: { callId: "session_test_local", sessionId: "session_test_local" },
  });

  console.log("1) Signature verification");
  const header = sign(rawBody, secret);
  assert(verifyWebhookSignature(rawBody, header, secret), "valid sig should pass");
  assert(
    !verifyWebhookSignature(rawBody, header, "wrong-secret"),
    "wrong secret should fail",
  );
  assert(
    !verifyWebhookSignature(rawBody + " ", header, secret),
    "tampered body should fail",
  );
  assert(
    !verifyWebhookSignature(
      rawBody,
      sign(rawBody, secret, Math.floor(Date.now() / 1000) - 400),
      secret,
    ),
    "stale timestamp should fail",
  );

  const email = `webhook-test-${Date.now()}@example.com`;
  const user = await prisma.user.create({
    data: {
      name: "Webhook Test",
      email,
      passwordHash: await hashPassword("test-password-123"),
    },
  });
  const borrower = await prisma.borrower.create({
    data: {
      userId: user.id,
      name: "Ahmed",
      phoneNumber: "+923009998877",
      amountBorrowed: 25000,
      outstandingAmount: 25000,
    },
  });
  const providerCallId = `session_test_${Date.now()}`;
  const call = await prisma.call.create({
    data: {
      borrowerId: borrower.id,
      providerCallId,
      status: "DISPATCHED",
      isDemo: false,
    },
  });

  const detail: UpliftSessionDetail = {
    sessionId: providerCallId,
    state: "completed",
    connected: true,
    endedBy: "callee",
    answeredAt: new Date(Date.now() - 120_000).toISOString(),
    endedAt: new Date().toISOString(),
    durationSec: 95,
    transcript: [
      { speaker: "agent", text: "السلام علیکم احمد، ادائیگی کے بارے میں بات کرنی تھی۔", atSec: 2 },
      { speaker: "caller", text: "جی، میں اگلے ہفتے ادا کر دوں گا۔", atSec: 10 },
    ],
    summary: {
      headline: "Borrower promised repayment next week",
      bullets: ["Confirmed identity", "Requested one more week"],
      facts: [{ label: "Next Step", value: "Follow up next week" }],
    },
    // Intentionally omit audioUrl — missing optional fields must not fail the update.
  };

  console.log("2) applySessionToCall with representative detail payload");
  const updated = await applySessionToCall(providerCallId, detail);
  assert(updated, "expected call update");
  assert(updated!.status === "COMPLETED", `status=${updated!.status}`);
  assert(updated!.summary?.includes("promised"), "summary should be saved");
  assert(updated!.summaryHeadline?.includes("promised"), "headline should be saved");
  assert(updated!.transcript?.includes("ادا"), "transcript should be saved");
  assert(
    updated!.borrowerResponse?.includes("ادا"),
    "borrower response should be extracted",
  );
  assert(updated!.duration === 95, "duration should be saved");
  assert(updated!.outcome, "outcome should be inferred");

  const refreshedBorrower = await prisma.borrower.findUniqueOrThrow({
    where: { id: borrower.id },
  });
  assert(
    refreshedBorrower.currentStatus !== "AWAITING_FIRST_CALL",
    "borrower status should update from outcome",
  );

  console.log("3) Partial payload without transcript/summary must not wipe existing data");
  const partial: UpliftSessionDetail = {
    state: "completed",
    connected: true,
    durationSec: 100,
    transcript: [],
  };
  const again = await applySessionToCall(providerCallId, partial);
  assert(again!.summary === updated!.summary, "summary must be preserved");
  assert(again!.transcript === updated!.transcript, "transcript must be preserved");
  assert(again!.duration === 100, "duration should update when provided");

  await prisma.call.delete({ where: { id: call.id } });
  await prisma.borrower.delete({ where: { id: borrower.id } });
  await prisma.user.delete({ where: { id: user.id } });

  console.log("All webhook processing tests passed.");
}

main()
  .catch(async (error) => {
    console.error("Webhook tests failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
