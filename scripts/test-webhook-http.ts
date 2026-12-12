/**
 * Exercises the webhook route handler against the local DB with a signed
 * call.completed payload. Session detail is provided via a fetch mock.
 */

import crypto from "node:crypto";
import { hashPassword } from "../src/lib/auth";
import { prisma } from "../src/lib/db";

function sign(rawBody: string, secret: string) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto
    .createHmac("sha256", secret)
    .update(`${t}.${rawBody}`)
    .digest("hex");
  return `t=${t},v1=${v1}`;
}

async function main() {
  const secret = "http-webhook-test-secret";
  process.env.UPLIFT_WEBHOOK_SECRET = secret;
  process.env.UPLIFT_API_KEY = "test-key";
  process.env.UPLIFT_AGENT_ID = "test-agent";
  process.env.UPLIFT_BASE_URL = "https://api.upliftai.org";

  const providerCallId = `session_http_${Date.now()}`;
  const email = `webhook-http-${Date.now()}@example.com`;
  const user = await prisma.user.create({
    data: {
      name: "HTTP Webhook",
      email,
      passwordHash: await hashPassword("test-password-123"),
    },
  });
  const borrower = await prisma.borrower.create({
    data: {
      userId: user.id,
      name: "Sara",
      phoneNumber: "+923001234567",
      amountBorrowed: 10000,
      outstandingAmount: 10000,
    },
  });
  await prisma.call.create({
    data: {
      borrowerId: borrower.id,
      providerCallId,
      status: "DISPATCHED",
      isDemo: false,
    },
  });

  const detailBody = {
    state: "completed",
    connected: true,
    durationSec: 42,
    endedAt: new Date().toISOString(),
    transcript: [
      { speaker: "agent", text: "Hello", atSec: 1 },
      { speaker: "caller", text: "I will pay next week", atSec: 5 },
    ],
    summary: {
      headline: "Promised next week",
      bullets: ["Identity confirmed"],
    },
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes(`/sessions/${providerCallId}/detail`)) {
      return new Response(JSON.stringify(detailBody), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const { POST } = await import("../src/app/api/webhooks/uplift/route");

    const unsigned = await POST(
      new Request("http://localhost/api/webhooks/uplift", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eventType: "call.completed",
          eventId: "unsigned",
          data: {},
        }),
      }),
    );
    if (unsigned.status !== 401) {
      throw new Error(`expected 401 without signature, got ${unsigned.status}`);
    }

    const eventId = `evt_${Date.now()}`;
    const rawBody = JSON.stringify({
      schemaVersion: "upliftai.call.v1",
      eventType: "call.completed",
      eventId,
      data: { callId: providerCallId, sessionId: providerCallId },
    });
    const res = await POST(
      new Request("http://localhost/api/webhooks/uplift", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-uplift-ai-signature": sign(rawBody, secret),
        },
        body: rawBody,
      }),
    );
    if (res.status !== 200) {
      throw new Error(`expected 200, got ${res.status}: ${await res.text()}`);
    }

    const call = await prisma.call.findUniqueOrThrow({
      where: { providerCallId },
    });
    if (call.status !== "COMPLETED") {
      throw new Error(`call status not updated: ${call.status}`);
    }
    if (!call.summary?.includes("Promised")) {
      throw new Error("summary missing after webhook");
    }
    if (!call.borrowerResponse?.includes("pay")) {
      throw new Error("borrower response missing after webhook");
    }

    const dup = await POST(
      new Request("http://localhost/api/webhooks/uplift", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-uplift-ai-signature": sign(rawBody, secret),
        },
        body: rawBody,
      }),
    );
    const dupBody = (await dup.json()) as { duplicate?: boolean };
    if (!dupBody.duplicate) {
      throw new Error("expected duplicate acknowledgement");
    }

    console.log("Webhook HTTP handler tests passed.");
  } finally {
    globalThis.fetch = originalFetch;
    await prisma.webhookEvent.deleteMany({
      where: { payload: { contains: providerCallId } },
    });
    await prisma.call.deleteMany({ where: { borrowerId: borrower.id } });
    await prisma.borrower.delete({ where: { id: borrower.id } });
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error("Webhook HTTP tests failed:", error);
  await prisma.$disconnect();
  process.exit(1);
});
