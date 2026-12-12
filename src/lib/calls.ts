import { BorrowerStatus, CallOutcome, CallStatus, Prisma } from "@prisma/client";
import type { Locale } from "@/i18n/dictionaries";
import { buildDemoCallCopy } from "@/lib/demo-call-copy";
import { prisma } from "@/lib/db";
import { extractPromisedRepaymentDate } from "@/lib/promise-date";
import {
  advanceAutoCallSchedule,
  borrowerEligibleForAutoCall,
} from "@/lib/scheduling";
import { saveRemoteAudio } from "@/lib/storage";
import { inferOutcomeFromText, mapOutcomeToBorrowerStatus } from "@/lib/status";
import {
  buildBorrowerInstructions,
  dispatchOutboundCall,
  getProviderMode,
  getSessionDetail,
  type UpliftSessionDetail,
} from "@/lib/uplift";

function decimalToString(value: Prisma.Decimal | number | string) {
  return value.toString();
}

export async function initiateBorrowerCall(userId: string, borrowerId: string) {
  const borrower = await prisma.borrower.findFirst({
    where: { id: borrowerId, userId, deletedAt: null },
    include: {
      calls: {
        orderBy: { createdAt: "desc" },
        take: 8,
        where: {
          status: { in: ["COMPLETED", "DEMO_COMPLETED", "ANSWERED"] },
        },
      },
      user: { include: { settings: true } },
    },
  });

  if (!borrower) {
    throw new Error("Borrower not found");
  }

  if (borrower.currentStatus === "REPAYMENT_COMPLETED") {
    throw new Error("Borrower has already completed repayment");
  }

  if (Number(borrower.outstandingAmount) <= 0) {
    throw new Error("Borrower has no outstanding amount");
  }

  const previousSummaries = borrower.calls
    .map((c) => c.summary)
    .filter((s): s is string => Boolean(s))
    .reverse();

  const instructions = buildBorrowerInstructions({
    borrowerName: borrower.name,
    phoneNumber: borrower.phoneNumber,
    outstandingAmount: decimalToString(borrower.outstandingAmount),
    amountBorrowed: decimalToString(borrower.amountBorrowed),
    expectedRepaymentDate: borrower.expectedRepaymentDate
      ? borrower.expectedRepaymentDate.toISOString().slice(0, 10)
      : null,
    initialContextText: borrower.initialContextText,
    currentStatus: borrower.currentStatus,
    previousSummaries,
    businessName: borrower.user.settings?.businessName,
  });

  const variables = {
    borrowerName: borrower.name,
    outstandingAmount: decimalToString(borrower.outstandingAmount),
    amountBorrowed: decimalToString(borrower.amountBorrowed),
    phoneNumber: borrower.phoneNumber,
    status: borrower.currentStatus,
  };

  const mode = getProviderMode();
  const locale: Locale =
    borrower.user.settings?.selectedLanguage === "ur" ? "ur" : "en";

  if (mode === "demo") {
    const result = await createDemoCall({
      borrowerId: borrower.id,
      instructions,
      variables,
      locale,
    });
    await advanceAutoCallSchedule(
      borrower.id,
      new Date(),
      result.call.promisedPaymentDate,
    );
    return result;
  }

  try {
    const response = await dispatchOutboundCall({
      toNumber: borrower.phoneNumber,
      variables,
      additionalInstructions: instructions,
      idempotencyKey: `borrower-${borrower.id}-${Date.now()}`,
    });

    const callId =
      response.callId ||
      (response as { sessionId?: string }).sessionId ||
      null;

    if (!callId) {
      throw new Error("Uplift dispatch response missing callId");
    }

    const call = await prisma.call.create({
      data: {
        borrowerId: borrower.id,
        providerCallId: callId,
        externalRef: response.externalRef,
        status: "DISPATCHED",
        isDemo: false,
        contextSnapshot: instructions,
      },
    });

    await prisma.borrower.update({
      where: { id: borrower.id },
      data: { lastCalledAt: new Date() },
    });

    // Advance schedule on dispatch so a failed dial cannot cause rapid re-attempts.
    await advanceAutoCallSchedule(borrower.id);

    return { call, mode: "real" as const };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Call failed";
    const failed = await prisma.call.create({
      data: {
        borrowerId: borrower.id,
        status: "FAILED",
        outcome: "FAILED",
        failureReason: message,
        endedAt: new Date(),
        isDemo: false,
        contextSnapshot: instructions,
      },
    });
    await advanceAutoCallSchedule(borrower.id);
    return { call: failed, mode: "real" as const, error: message };
  }
}

/**
 * Used by the background scheduler. Reuses the same dispatch path as manual calls.
 */
export async function initiateScheduledBorrowerCall(
  userId: string,
  borrowerId: string,
) {
  const borrower = await prisma.borrower.findFirst({
    where: { id: borrowerId, userId, deletedAt: null },
  });
  if (!borrower) {
    throw new Error("Borrower not found");
  }
  if (!borrowerEligibleForAutoCall(borrower)) {
    throw new Error("Borrower is not eligible for automatic calling");
  }

  const active = await prisma.call.findFirst({
    where: {
      borrowerId,
      status: { in: ["QUEUED", "DISPATCHED", "DIALING", "RINGING", "ANSWERED"] },
      startedAt: { gte: new Date(Date.now() - 2 * 60 * 60 * 1000) },
    },
  });
  if (active) {
    throw new Error("Borrower already has an in-progress call");
  }

  return initiateBorrowerCall(userId, borrowerId);
}

async function createDemoCall(input: {
  borrowerId: string;
  instructions: string;
  variables: Record<string, string>;
  locale: Locale;
}) {
  const startedAt = new Date();
  const duration = 95 + Math.floor(Math.random() * 40);
  const endedAt = new Date(startedAt.getTime() + duration * 1000);
  const promiseDate = new Date();
  promiseDate.setDate(promiseDate.getDate() + 5);

  const copy = buildDemoCallCopy({
    locale: input.locale,
    borrowerName: input.variables.borrowerName,
    outstandingAmount: input.variables.outstandingAmount,
    promiseDate,
  });

  const call = await prisma.call.create({
    data: {
      borrowerId: input.borrowerId,
      providerCallId: `demo_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`,
      status: "DEMO_COMPLETED",
      startedAt,
      endedAt,
      duration,
      summary: copy.summary,
      summaryHeadline: copy.summaryHeadline,
      transcript: JSON.stringify(copy.transcript),
      borrowerResponse: copy.borrowerResponse,
      promisedPaymentDate: promiseDate,
      outcome: "REQUESTED_TIME",
      isDemo: true,
      contextSnapshot: input.instructions,
    },
  });

  await prisma.borrower.update({
    where: { id: input.borrowerId },
    data: {
      lastCalledAt: startedAt,
      currentStatus: "REQUESTED_MORE_TIME",
      nextFollowUpAt: promiseDate,
      expectedRepaymentDate: promiseDate,
    },
  });

  return { call, mode: "demo" as const };
}

export async function syncCallFromProvider(providerCallId: string) {
  const detail = await getSessionDetail(providerCallId, true);
  return applySessionToCall(providerCallId, detail);
}

function summarizeSession(detail: UpliftSessionDetail, fallback?: string | null) {
  const parts = [
    detail.summary?.headline,
    ...(detail.summary?.bullets || []),
  ].filter((p): p is string => Boolean(p && String(p).trim()));

  if (parts.length) return parts.join(" — ");
  return fallback ?? null;
}

function structuredPromisedDate(detail: UpliftSessionDetail): Date | null {
  const payload = detail.conversion?.payload;
  if (payload) {
    for (const key of [
      "promisedPaymentDate",
      "promiseDate",
      "paymentDate",
      "dueDate",
    ]) {
      const raw = payload[key];
      if (typeof raw === "string" || typeof raw === "number") {
        const d = new Date(raw);
        if (!Number.isNaN(d.getTime())) return d;
      }
    }
  }

  const facts = detail.summary?.facts;
  if (Array.isArray(facts)) {
    for (const fact of facts) {
      const label = (fact.label || "").toLowerCase();
      if (
        label.includes("promise") ||
        label.includes("payment date") ||
        label.includes("repayment") ||
        label.includes("follow")
      ) {
        const d = new Date(String(fact.value));
        if (!Number.isNaN(d.getTime())) return d;
      }
    }
  }

  return null;
}

function resolvePromisedRepaymentDate(input: {
  detail: UpliftSessionDetail;
  existingPromised: Date | null;
  summary: string | null;
  borrowerResponse: string | null;
  transcriptText: string | null;
  referenceAt: Date;
}): Date | null {
  // Idempotent: once a call has a promised date, keep it across webhook retries.
  if (input.existingPromised) return input.existingPromised;

  let transcriptUtterances: string[] = [];
  if (input.transcriptText) {
    try {
      const turns = JSON.parse(input.transcriptText) as Array<{
        speaker?: string;
        text?: string;
      }>;
      if (Array.isArray(turns)) {
        transcriptUtterances = turns
          .filter(
            (t) =>
              t.speaker === "caller" ||
              t.speaker === "borrower" ||
              t.speaker === "user",
          )
          .map((t) => t.text || "")
          .filter(Boolean);
      }
    } catch {
      // ignore
    }
  }

  if (input.borrowerResponse) {
    transcriptUtterances.push(input.borrowerResponse);
  }

  const extracted = extractPromisedRepaymentDate({
    referenceAt: input.referenceAt,
    borrowerUtterances: transcriptUtterances,
    summaryText: input.summary,
    structuredDate: structuredPromisedDate(input.detail),
  });

  return extracted?.date ?? null;
}

export async function applySessionToCall(
  providerCallId: string,
  detail: UpliftSessionDetail,
) {
  const call = await prisma.call.findUnique({
    where: { providerCallId },
  });
  if (!call) {
    console.warn("Webhook/session sync: no local call for provider id", {
      providerCallId,
    });
    return null;
  }

  const status = mapProviderState(detail);

  const hasTranscript = Array.isArray(detail.transcript) && detail.transcript.length > 0;
  const transcriptText = hasTranscript
    ? JSON.stringify(detail.transcript)
    : call.transcript;

  const summary = summarizeSession(detail, call.summary);
  const summaryHeadline =
    detail.summary?.headline?.trim() || call.summaryHeadline || null;

  const borrowerResponse = hasTranscript
    ? detail.transcript
        ?.filter((t) => t.speaker === "caller" || t.speaker === "borrower")
        .map((t) => t.text)
        .join(" ") || call.borrowerResponse
    : call.borrowerResponse;

  let outcome =
    call.outcome ||
    inferFromSession(detail, summary || borrowerResponse || "");

  const referenceAt = detail.endedAt
    ? new Date(detail.endedAt)
    : detail.answeredAt
      ? new Date(detail.answeredAt)
      : call.endedAt || call.startedAt;

  const alreadyHadPromise = Boolean(call.promisedPaymentDate);
  const promisedPaymentDate = resolvePromisedRepaymentDate({
    detail,
    existingPromised: call.promisedPaymentDate,
    summary,
    borrowerResponse,
    transcriptText,
    referenceAt,
  });

  if (
    !call.outcome &&
    promisedPaymentDate &&
    (outcome === "OTHER" || outcome === "REQUESTED_TIME")
  ) {
    outcome = "PROMISED_PAYMENT";
  }

  // Clear cached translations when source English content changes.
  const sourceChanged =
    summary !== call.summary ||
    summaryHeadline !== call.summaryHeadline ||
    borrowerResponse !== call.borrowerResponse ||
    transcriptText !== call.transcript;

  let recordingUrl = call.recordingUrl;
  if (detail.audioUrl) {
    // Prefer a durable local copy — Uplift presigned URLs expire (~1 hour).
    if (!recordingUrl || recordingUrl.startsWith("http")) {
      const persisted = await saveRemoteAudio(
        detail.audioUrl,
        `recordings/${call.borrowerId}`,
      );
      recordingUrl = persisted || detail.audioUrl;
    }
  }

  const updated = await prisma.call.update({
    where: { id: call.id },
    data: {
      status,
      endedAt: detail.endedAt ? new Date(detail.endedAt) : call.endedAt,
      duration: detail.durationSec ?? call.duration,
      summary,
      summaryHeadline,
      transcript: transcriptText,
      recordingUrl,
      borrowerResponse,
      promisedPaymentDate,
      outcome,
      failureReason: detail.failureReason || call.failureReason,
      ...(sourceChanged
        ? {
            summaryUr: null,
            summaryHeadlineUr: null,
            borrowerResponseUr: null,
            transcriptUr: null,
            translationSourceHash: null,
          }
        : {}),
    },
  });

  const borrowerStatus = mapOutcomeToBorrowerStatus(outcome);
  const shouldWritePromiseDates =
    Boolean(promisedPaymentDate) && !alreadyHadPromise;

  if (borrowerStatus || shouldWritePromiseDates) {
    const data: {
      currentStatus?: BorrowerStatus;
      nextFollowUpAt?: Date | null;
      expectedRepaymentDate?: Date | null;
      outstandingAmount?: Prisma.Decimal;
      autoCallEnabled?: boolean;
      nextScheduledCallAt?: Date | null;
      autoCallInFlight?: boolean;
    } = {};

    if (borrowerStatus) {
      data.currentStatus = borrowerStatus;
    }

    if (outcome === "COMPLETED_PAYMENT") {
      data.outstandingAmount = new Prisma.Decimal(0);
      data.nextFollowUpAt = null;
      data.autoCallEnabled = false;
      data.nextScheduledCallAt = null;
      data.autoCallInFlight = false;
    } else if (shouldWritePromiseDates && promisedPaymentDate) {
      // Only first successful extraction updates expected repayment (idempotent).
      data.expectedRepaymentDate = promisedPaymentDate;
      data.nextFollowUpAt = promisedPaymentDate;
    } else if (
      borrowerStatus === "DISPUTED_AMOUNT" ||
      borrowerStatus === "ESCALATED_FOR_REVIEW"
    ) {
      data.autoCallEnabled = false;
      data.nextScheduledCallAt = null;
      data.autoCallInFlight = false;
    }

    if (Object.keys(data).length > 0) {
      await prisma.borrower.update({
        where: { id: call.borrowerId },
        data,
      });
    }
  }

  // Keep automatic schedule aligned after results land (idempotent with dispatch advance).
  if (status === "COMPLETED" || status === "NO_ANSWER" || status === "BUSY" || status === "FAILED") {
    await advanceAutoCallSchedule(
      call.borrowerId,
      detail.endedAt ? new Date(detail.endedAt) : new Date(),
      promisedPaymentDate,
    );
  }

  return updated;
}

function mapProviderState(detail: UpliftSessionDetail): CallStatus {
  const state = (detail.state || "").toLowerCase();
  if (state === "completed" && detail.connected) return "COMPLETED";
  if (state === "answered" || state === "active") return "ANSWERED";
  if (state === "ringing") return "RINGING";
  if (state === "dialing" || state === "dispatched") return "DIALING";
  if (state === "failed") {
    const reason = (detail.failureReason || detail.outcome || "").toLowerCase();
    if (reason.includes("busy")) return "BUSY";
    if (reason.includes("no_answer") || reason.includes("no-answer")) {
      return "NO_ANSWER";
    }
    return "FAILED";
  }
  if (state === "completed" && !detail.connected) {
    const reason = (detail.failureReason || detail.outcome || "").toLowerCase();
    if (reason.includes("busy")) return "BUSY";
    return "NO_ANSWER";
  }
  return "DISPATCHED";
}

function inferFromSession(
  detail: UpliftSessionDetail,
  text: string,
): CallOutcome {
  if (!detail.connected && (detail.state === "failed" || detail.state === "completed")) {
    const reason = (detail.failureReason || detail.outcome || "").toLowerCase();
    if (reason.includes("busy")) return "UNABLE_TO_REACH";
    if (reason.includes("no_answer") || reason.includes("no-answer")) {
      return "UNABLE_TO_REACH";
    }
    return "FAILED";
  }
  if (detail.callback) return "CALLBACK_REQUESTED";
  const payload = detail.conversion?.payload;
  if (payload) {
    const raw = JSON.stringify(payload).toLowerCase();
    if (raw.includes("promis")) return "PROMISED_PAYMENT";
    if (raw.includes("dispute")) return "DISPUTED";
    if (raw.includes("paid") || raw.includes("completed")) return "ALREADY_PAID";
  }
  return inferOutcomeFromText(text);
}
