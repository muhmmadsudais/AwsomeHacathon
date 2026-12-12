import { NextResponse } from "next/server";
import { applySessionToCall } from "@/lib/calls";
import { prisma } from "@/lib/db";
import { getSessionDetail, verifyWebhookSignature } from "@/lib/uplift";

type WebhookPayload = {
  type?: string;
  eventId?: string;
  eventType?: string;
  data?: {
    callId?: string;
    sessionId?: string;
    ref?: string;
  };
};

function safeErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return "unknown error";
}

export async function POST(req: Request) {
  const rawBody = await req.text();

  // Portal "Test" ping has no event envelope — answer before signature/event switch.
  try {
    const maybePing = JSON.parse(rawBody) as { type?: string };
    if (maybePing.type === "ping") {
      const secret = process.env.UPLIFT_WEBHOOK_SECRET || "";
      const signature = req.headers.get("x-uplift-ai-signature");
      if (secret) {
        const valid = verifyWebhookSignature(rawBody, signature, secret);
        if (!valid) {
          console.warn("Uplift webhook ping rejected: invalid signature");
          return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
        }
      }
      return NextResponse.json({ ok: true });
    }
  } catch {
    // continue — may still be a valid event with odd whitespace
  }

  const secret = process.env.UPLIFT_WEBHOOK_SECRET || "";
  const signature = req.headers.get("x-uplift-ai-signature");

  if (!secret) {
    console.warn(
      "UPLIFT_WEBHOOK_SECRET is not set — accepting unsigned webhook (not recommended for production)",
    );
  } else {
    const valid = verifyWebhookSignature(rawBody, signature, secret);
    if (!valid) {
      console.warn("Uplift webhook rejected: invalid or missing signature", {
        hasSignatureHeader: Boolean(signature),
        bodyBytes: rawBody.length,
      });
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
  }

  let payload: WebhookPayload;
  try {
    payload = JSON.parse(rawBody) as WebhookPayload;
  } catch {
    console.warn("Uplift webhook rejected: invalid JSON", {
      bodyBytes: rawBody.length,
    });
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const eventId = payload.eventId || `anon_${Date.now()}`;
  const eventType = payload.eventType || "unknown";
  const providerCallId =
    payload.data?.callId || payload.data?.sessionId || payload.data?.ref || null;

  const existing = await prisma.webhookEvent.findUnique({ where: { eventId } });
  if (existing?.processed) {
    return NextResponse.json({ ok: true, duplicate: true });
  }

  await prisma.webhookEvent.upsert({
    where: { eventId },
    update: {
      eventType,
      payload: rawBody,
    },
    create: {
      eventId,
      eventType,
      payload: rawBody,
    },
  });

  console.info("Uplift webhook received", {
    eventId,
    eventType,
    providerCallId,
  });

  if (eventType === "call.completed") {
    if (!providerCallId) {
      console.warn("call.completed missing callId/sessionId", { eventId });
      await prisma.webhookEvent.update({
        where: { eventId },
        data: { processed: true },
      });
      return NextResponse.json({ ok: true, skipped: "missing_call_id" });
    }

    try {
      const detail = await getSessionDetail(providerCallId, true);
      const updated = await applySessionToCall(providerCallId, detail);

      if (!updated) {
        // Unknown call id — acknowledge so Uplift does not keep retrying forever.
        console.warn("call.completed for unknown local call", {
          eventId,
          providerCallId,
          state: detail.state,
          connected: detail.connected,
        });
        await prisma.webhookEvent.update({
          where: { eventId },
          data: { processed: true },
        });
        return NextResponse.json({ ok: true, skipped: "unknown_call" });
      }

      console.info("call.completed applied", {
        eventId,
        providerCallId,
        callId: updated.id,
        status: updated.status,
        hasSummary: Boolean(updated.summary),
        hasTranscript: Boolean(updated.transcript),
        hasRecording: Boolean(updated.recordingUrl),
        hasResponse: Boolean(updated.borrowerResponse),
      });
    } catch (error) {
      // Return 5xx so Uplift retries transient session-detail / DB failures.
      console.error("Webhook call sync failed", {
        eventId,
        providerCallId,
        message: safeErrorMessage(error),
      });
      return NextResponse.json(
        { error: "Sync failed", retryable: true },
        { status: 502 },
      );
    }
  }

  await prisma.webhookEvent.update({
    where: { eventId },
    data: { processed: true },
  });

  return NextResponse.json({ ok: true });
}
