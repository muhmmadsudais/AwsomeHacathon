/**
 * Server-side translation for call display (never expose keys to the client).
 *
 * Providers:
 * - google: Cloud Translation API v2 (TRANSLATE_API_KEY required)
 * - libretranslate: TRANSLATE_API_URL (+ optional TRANSLATE_API_KEY)
 * - none / unset: translation disabled; originals are shown
 */

import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";

export type TranslateProvider = "google" | "libretranslate" | "none";

export function getTranslateProvider(): TranslateProvider {
  const raw = (process.env.TRANSLATE_PROVIDER || "").toLowerCase();
  if (raw === "google" || raw === "libretranslate") return raw;
  if (process.env.TRANSLATE_API_KEY && !raw) return "google";
  if (process.env.TRANSLATE_API_URL && !raw) return "libretranslate";
  return "none";
}

export function isTranslationConfigured() {
  return getTranslateProvider() !== "none";
}

function looksMostlyUrdu(text: string) {
  const letters = text.replace(/[^A-Za-z\u0600-\u06FF]/g, "");
  if (!letters) return false;
  const urdu = (letters.match(/[\u0600-\u06FF]/g) || []).length;
  return urdu / letters.length > 0.4;
}

async function translateGoogle(texts: string[], target: "ur" | "en") {
  const key = process.env.TRANSLATE_API_KEY;
  if (!key) throw new Error("TRANSLATE_API_KEY is missing");

  const res = await fetch(
    `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(key)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        q: texts,
        target,
        source: target === "ur" ? "en" : "ur",
        format: "text",
      }),
    },
  );
  const body = (await res.json()) as {
    data?: { translations?: Array<{ translatedText?: string }> };
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(body.error?.message || `Google Translate error (${res.status})`);
  }
  return (body.data?.translations || []).map((t, i) => t.translatedText || texts[i]);
}

async function translateLibre(texts: string[], target: "ur" | "en") {
  const base = (process.env.TRANSLATE_API_URL || "").replace(/\/$/, "");
  if (!base) throw new Error("TRANSLATE_API_URL is missing");

  const out: string[] = [];
  for (const q of texts) {
    const res = await fetch(`${base}/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        q,
        source: target === "ur" ? "en" : "ur",
        target,
        format: "text",
        ...(process.env.TRANSLATE_API_KEY
          ? { api_key: process.env.TRANSLATE_API_KEY }
          : {}),
      }),
    });
    const body = (await res.json()) as {
      translatedText?: string;
      error?: string;
    };
    if (!res.ok || !body.translatedText) {
      throw new Error(body.error || `LibreTranslate error (${res.status})`);
    }
    out.push(body.translatedText);
  }
  return out;
}

export async function translateTexts(
  texts: string[],
  target: "ur" | "en" = "ur",
): Promise<string[] | null> {
  if (!texts.length) return [];
  const provider = getTranslateProvider();
  if (provider === "none") return null;

  try {
    if (provider === "google") return await translateGoogle(texts, target);
    return await translateLibre(texts, target);
  } catch (error) {
    console.error(
      "Translation failed",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

export async function translateText(
  text: string,
  target: "ur" | "en" = "ur",
): Promise<string | null> {
  if (!text.trim()) return text;
  if (target === "ur" && looksMostlyUrdu(text)) return text;
  const result = await translateTexts([text], target);
  return result?.[0] ?? null;
}

type TranscriptTurn = { speaker: string; text: string; atSec?: number };

function parseTranscript(raw: string | null | undefined): TranscriptTurn[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as TranscriptTurn[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function contentHash(parts: Array<string | null | undefined>) {
  return createHash("sha256")
    .update(parts.map((p) => p || "").join("\u0000"))
    .digest("hex")
    .slice(0, 32);
}

export type CallDisplayFields = {
  summary: string | null;
  summaryHeadline: string | null;
  borrowerResponse: string | null;
  transcript: TranscriptTurn[];
  translationPending?: boolean;
  translationFailed?: boolean;
};

/**
 * Returns locale-appropriate call fields. Originals are never overwritten.
 * Urdu translations are cached on the Call row when a provider is configured.
 */
export async function presentCallForLocale(
  call: {
    id: string;
    summary: string | null;
    summaryHeadline: string | null;
    borrowerResponse: string | null;
    transcript: string | null;
    summaryUr?: string | null;
    summaryHeadlineUr?: string | null;
    borrowerResponseUr?: string | null;
    transcriptUr?: string | null;
    translationSourceHash?: string | null;
  },
  locale: "en" | "ur",
): Promise<CallDisplayFields> {
  const transcript = parseTranscript(call.transcript);

  if (locale !== "ur") {
    return {
      summary: call.summary,
      summaryHeadline: call.summaryHeadline,
      borrowerResponse: call.borrowerResponse,
      transcript,
    };
  }

  // Already Urdu (or empty) — no provider needed.
  const originals = [
    call.summaryHeadline,
    call.summary,
    call.borrowerResponse,
    ...transcript.map((t) => t.text),
  ].filter((t): t is string => Boolean(t && t.trim()));

  if (originals.length === 0) {
    return {
      summary: call.summary,
      summaryHeadline: call.summaryHeadline,
      borrowerResponse: call.borrowerResponse,
      transcript,
    };
  }

  if (originals.every(looksMostlyUrdu)) {
    return {
      summary: call.summary,
      summaryHeadline: call.summaryHeadline,
      borrowerResponse: call.borrowerResponse,
      transcript,
    };
  }

  const hash = contentHash([
    call.summaryHeadline,
    call.summary,
    call.borrowerResponse,
    call.transcript,
  ]);

  const cacheFresh =
    call.translationSourceHash === hash &&
    (call.summaryUr != null ||
      call.summaryHeadlineUr != null ||
      call.borrowerResponseUr != null ||
      call.transcriptUr != null);

  if (cacheFresh) {
    return {
      summary: call.summaryUr ?? call.summary,
      summaryHeadline: call.summaryHeadlineUr ?? call.summaryHeadline,
      borrowerResponse: call.borrowerResponseUr ?? call.borrowerResponse,
      transcript: parseTranscript(call.transcriptUr) || transcript,
    };
  }

  if (!isTranslationConfigured()) {
    return {
      summary: call.summary,
      summaryHeadline: call.summaryHeadline,
      borrowerResponse: call.borrowerResponse,
      transcript,
      translationPending: true,
    };
  }

  try {
    const fieldsToTranslate: Array<{ key: string; value: string }> = [];
    if (call.summaryHeadline && !looksMostlyUrdu(call.summaryHeadline)) {
      fieldsToTranslate.push({ key: "headline", value: call.summaryHeadline });
    }
    if (call.summary && !looksMostlyUrdu(call.summary)) {
      fieldsToTranslate.push({ key: "summary", value: call.summary });
    }
    if (call.borrowerResponse && !looksMostlyUrdu(call.borrowerResponse)) {
      fieldsToTranslate.push({ key: "response", value: call.borrowerResponse });
    }

    const turnIndexes: number[] = [];
    transcript.forEach((turn, idx) => {
      if (turn.text && !looksMostlyUrdu(turn.text)) {
        turnIndexes.push(idx);
        fieldsToTranslate.push({ key: `turn:${idx}`, value: turn.text });
      }
    });

    const translated = await translateTexts(
      fieldsToTranslate.map((f) => f.value),
      "ur",
    );
    if (!translated) {
      return {
        summary: call.summary,
        summaryHeadline: call.summaryHeadline,
        borrowerResponse: call.borrowerResponse,
        transcript,
        translationFailed: true,
      };
    }

    const byKey = new Map(
      fieldsToTranslate.map((f, i) => [f.key, translated[i] || f.value]),
    );

    const summaryHeadlineUr =
      byKey.get("headline") ?? call.summaryHeadlineUr ?? call.summaryHeadline;
    const summaryUr = byKey.get("summary") ?? call.summaryUr ?? call.summary;
    const borrowerResponseUr =
      byKey.get("response") ?? call.borrowerResponseUr ?? call.borrowerResponse;

    const translatedTurns = transcript.map((turn, idx) => ({
      ...turn,
      text: byKey.get(`turn:${idx}`) ?? turn.text,
    }));
    const transcriptUr = JSON.stringify(translatedTurns);

    await prisma.call.update({
      where: { id: call.id },
      data: {
        summaryUr,
        summaryHeadlineUr,
        borrowerResponseUr,
        transcriptUr,
        translationSourceHash: hash,
      },
    });

    return {
      summary: summaryUr,
      summaryHeadline: summaryHeadlineUr,
      borrowerResponse: borrowerResponseUr,
      transcript: translatedTurns,
    };
  } catch (error) {
    console.error(
      "presentCallForLocale failed",
      error instanceof Error ? error.message : error,
    );
    return {
      summary: call.summary,
      summaryHeadline: call.summaryHeadline,
      borrowerResponse: call.borrowerResponse,
      transcript,
      translationFailed: true,
    };
  }
}
