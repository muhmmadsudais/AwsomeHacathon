/**
 * Uplift AI provider integration.
 * Docs: https://docs.upliftai.org/
 * Outbound: POST /v1/realtime-assistants/{id}/call
 * Session detail: GET /v1/realtime-assistants/sessions/{sessionId}?include_audio_url=true
 * Voice change: POST /v1/realtime-assistants/{id} (full config replace)
 */

import crypto from "node:crypto";

export type UpliftCallRequest = {
  toNumber: string;
  variables?: Record<string, string | number | boolean>;
  additionalInstructions?: string;
  idempotencyKey?: string;
};

export type UpliftCallResponse = {
  callId: string;
  externalRef?: string;
  status: string;
};

export type UpliftSessionDetail = {
  sessionId?: string;
  state?: string;
  connected?: boolean;
  endedBy?: string;
  failureReason?: string;
  outcome?: string;
  answeredAt?: string;
  endedAt?: string;
  durationSec?: number;
  transcript?: Array<{ speaker: string; text: string; atSec?: number }>;
  summary?: {
    headline?: string;
    bullets?: string[];
    facts?:
      | Record<string, unknown>
      | Array<{ label?: string; value?: unknown }>;
  };
  audioUrl?: string;
  conversion?: { payload?: Record<string, unknown>; goalKind?: string };
  callback?: {
    reason?: string;
    requestedText?: string;
    status?: string;
  };
  variables?: Record<string, unknown>;
};

export type VoiceOption = {
  id: string;
  name: string;
  description: string;
  gender: string;
  language: string;
  sampleText?: string;
};

const CURATED_VOICES: VoiceOption[] = [
  {
    id: "helpdesk-agent",
    name: "Helpdesk Agent",
    description: "Warm female customer service voice — patient, empathetic.",
    gender: "Female",
    language: "Standard Urdu",
    sampleText: "السلام علیکم، میں آپ کی ادائیگی کے بارے میں بات کرنے کے لیے کال کر رہی ہوں۔",
  },
  {
    id: "v_meklc281",
    name: "Info / Education V2",
    description: "Clear, articulate Urdu voice suited to explanations.",
    gender: "Female",
    language: "Standard Urdu",
    sampleText: "آپ کی واجب الادا رقم پچیس ہزار روپے ہے۔ کب تک ادا کر سکیں گے؟",
  },
  {
    id: "v_8eelc901",
    name: "Info / Education",
    description: "Natural informational Urdu voice.",
    gender: "Female",
    language: "Standard Urdu",
    sampleText: "مہربانی فرما کر بتائیں کہ آپ کب ادائیگی کر سکیں گے۔",
  },
  {
    id: "v_30s70t3a",
    name: "Nostalgic News",
    description: "Classic broadcaster style.",
    gender: "Male",
    language: "Standard Urdu",
    sampleText: "ہم آپ سے صرف ادائیگی کی صورتحال جاننے کے لیے رابطہ کر رہے ہیں۔",
  },
  {
    id: "v_yypgzenx",
    name: "Dada Jee",
    description: "Warm storytelling elder voice.",
    gender: "Male",
    language: "Standard Urdu",
    sampleText: "بیٹا، صرف یہ پوچھنا تھا کہ ادائیگی کا کیا پروگرام ہے؟",
  },
];

export function getProviderMode(): "demo" | "real" {
  const mode = (process.env.CALL_PROVIDER_MODE || "demo").toLowerCase();
  if (mode === "real") {
    if (!process.env.UPLIFT_API_KEY || !process.env.UPLIFT_AGENT_ID) {
      return "demo";
    }
    return "real";
  }
  return "demo";
}

export function isRealModeConfigured() {
  return Boolean(process.env.UPLIFT_API_KEY && process.env.UPLIFT_AGENT_ID);
}

function baseUrl() {
  return (process.env.UPLIFT_BASE_URL || "https://api.upliftai.org").replace(/\/$/, "");
}

function apiKey() {
  const key = process.env.UPLIFT_API_KEY;
  if (!key) throw new Error("UPLIFT_API_KEY is missing");
  return key;
}

function agentId() {
  const id = process.env.UPLIFT_AGENT_ID;
  if (!id) throw new Error("UPLIFT_AGENT_ID is missing");
  return id;
}

async function upliftFetch(path: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });

  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }

  if (!res.ok) {
    const message =
      typeof body === "object" && body && "message" in body
        ? String((body as { message: unknown }).message)
        : typeof body === "object" && body && "error" in body
          ? String((body as { error: unknown }).error)
          : `Uplift API error (${res.status})`;
    const err = new Error(message) as Error & { status?: number; body?: unknown };
    err.status = res.status;
    err.body = body;
    throw err;
  }

  return body;
}

export async function dispatchOutboundCall(
  request: UpliftCallRequest,
): Promise<UpliftCallResponse> {
  const headers: Record<string, string> = {};
  if (request.idempotencyKey) {
    headers["Idempotency-Key"] = request.idempotencyKey.slice(0, 256);
  }

  const body = await upliftFetch(`/v1/realtime-assistants/${agentId()}/call`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      toNumber: request.toNumber,
      variables: request.variables,
      additionalInstructions: request.additionalInstructions?.slice(0, 2000),
    }),
  });

  return body as UpliftCallResponse;
}

/**
 * Full post-call record (transcript, summary, conversion, optional audioUrl).
 * Status-only polling uses `/sessions/{id}` — that endpoint does NOT include
 * transcript/summary/recording. Webhooks must use `/detail`.
 */
export async function getSessionDetail(
  sessionId: string,
  includeAudio = true,
): Promise<UpliftSessionDetail> {
  const qs = includeAudio ? "?include_audio_url=true" : "";
  const body = await upliftFetch(
    `/v1/realtime-assistants/sessions/${encodeURIComponent(sessionId)}/detail${qs}`,
    { method: "GET" },
  );
  return body as UpliftSessionDetail;
}

/** Lean in-flight status — safe to poll while a call is live. */
export async function getSessionStatus(
  sessionId: string,
): Promise<UpliftSessionDetail> {
  const body = await upliftFetch(
    `/v1/realtime-assistants/sessions/${encodeURIComponent(sessionId)}`,
    { method: "GET" },
  );
  return body as UpliftSessionDetail;
}

export async function getAssistantConfig() {
  return upliftFetch(`/v1/realtime-assistants/${agentId()}`, { method: "GET" });
}

/**
 * Updates assistant TTS voice. Uplift replaces config rather than merging,
 * so we read current config, change voiceId, and send it back.
 */
export async function updateAssistantVoice(voiceId: string) {
  const current = (await getAssistantConfig()) as {
    name?: string;
    description?: string;
    public?: boolean;
    config?: Record<string, unknown>;
  };

  const config = { ...(current.config || {}) } as Record<string, unknown>;
  const tts = {
    ...((config.tts as Record<string, unknown>) || {}),
  };
  const ttsDefault = {
    ...((tts.default as Record<string, unknown>) || {
      provider: "upliftai",
      outputFormat: "MP3_22050_32",
    }),
    provider: "upliftai",
    voiceId,
  };
  tts.default = ttsDefault;
  config.tts = tts;

  return upliftFetch(`/v1/realtime-assistants/${agentId()}`, {
    method: "POST",
    body: JSON.stringify({
      name: current.name,
      description: current.description,
      public: current.public ?? false,
      config,
    }),
  });
}

export function listCuratedVoices() {
  return CURATED_VOICES;
}

export async function synthesizePreview(voiceId: string, text: string) {
  const res = await fetch(`${baseUrl()}/v1/synthesis/text-to-speech`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      voiceId,
      text,
      outputFormat: "MP3_22050_128",
    }),
  });
  if (!res.ok) {
    throw new Error(`Voice preview failed (${res.status})`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export function verifyWebhookSignature(
  rawBody: string,
  header: string | null,
  secret: string,
) {
  if (!header) return false;
  const m = /^t=(\d+),v1=([0-9a-f]+)$/.exec(header);
  if (!m) return false;
  const [, t, sig] = m;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${t}.${rawBody}`)
    .digest("hex");
  if (expected.length !== sig.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
}

export function buildBorrowerInstructions(input: {
  borrowerName: string;
  phoneNumber: string;
  outstandingAmount: string;
  amountBorrowed: string;
  expectedRepaymentDate?: string | null;
  initialContextText?: string | null;
  currentStatus: string;
  previousSummaries: string[];
  businessName?: string | null;
}) {
  const lines = [
    `Borrower name: ${input.borrowerName}.`,
    `Outstanding amount: PKR ${input.outstandingAmount} (originally borrowed PKR ${input.amountBorrowed}).`,
    input.expectedRepaymentDate
      ? `Expected repayment date on file: ${input.expectedRepaymentDate}.`
      : "No expected repayment date is on file.",
    `Current status in our system: ${input.currentStatus}.`,
    "Speak only in natural Urdu (Nastaleeq). Be polite, calm, and non-threatening.",
    "Confirm you are speaking to the borrower by name before discussing money.",
    "Explain you are following up about the outstanding loan repayment.",
    "Do NOT claim a payment was received unless our system confirms it.",
    "Ask when they can repay. You need a specific repayment date or a clear relative date (tomorrow, in 3 days, next week, or a calendar date).",
    "If their answer is vague (I'll try, maybe, soon, I'll see), politely ask once more for a concrete day. Do not pressure them.",
    "When they give a relative answer such as 'in three days', convert it to a calendar date in Pakistan (Asia/Karachi) and confirm it aloud before ending, e.g. 'بس تصدیق کر لوں، آپ [تاریخ] کو ادائیگی کریں گے، درست ہے؟'",
    "Repeat the confirmed date clearly so it is captured in the conversation.",
    "If they dispute the amount or raise a sensitive issue, politely say a human colleague will review and end the call.",
    "Never harass, threaten, or argue. If they refuse, thank them and end the call.",
  ];

  if (input.businessName) {
    lines.unshift(`You represent ${input.businessName}.`);
  }

  if (input.initialContextText) {
    lines.push(`Owner-provided context and instructions: ${input.initialContextText}`);
  }

  if (input.previousSummaries.length) {
    lines.push("Previous conversation history (most recent last):");
    for (const summary of input.previousSummaries.slice(-5)) {
      lines.push(`- ${summary}`);
    }
    lines.push("Do not re-ask questions that were already clearly answered.");
  } else {
    lines.push("This is the first follow-up call for this borrower.");
  }

  return truncateInstructions(lines.join("\n"));
}

function truncateInstructions(text: string, max = 2000) {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}
