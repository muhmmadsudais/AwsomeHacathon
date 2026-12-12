/**
 * Extract a clear promised repayment date from call transcript / summary text.
 * Uses Asia/Karachi calendar days for relative phrases. Refuses vague commitments.
 */

const KARACHI = "Asia/Karachi";

const VAGUE_PATTERNS =
  /\b(i'?ll try|i will try|maybe|perhaps|not sure|i'?ll see|we'?ll see|soon|asap|as soon as possible|hopefully|insha.?allah only|whenever|some day|someday)\b|کوشش کرو?ں گا|شاید|دیکھتے ہیں|جلد از جلد|جتنی جلدی|جلد ہی(?!\s*\d)|ممکن ہے/i;

const COMMITMENT_PATTERNS =
  /\b(i will pay|i'?ll pay|i can pay|i will make (the )?payment|i promise|will repay|will clear|definitely pay|surely pay|commit to pay|payment on|pay by|pay on)\b|ادا کر(وں|یں|ے) گا|ادا کر دوں گا|ادا کر دیں گے|وعدہ|ضرور ادا|پورا کر دوں گا|جمع کر(ا)? دوں گا/i;

const MONTHS: Record<string, number> = {
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
};

export type PromiseDateResult = {
  date: Date;
  source: "relative" | "absolute" | "structured";
  rawMatch: string;
};

function karachiYmd(date: Date): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: KARACHI,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value || 0);
  return { y: get("year"), m: get("month"), d: get("day") };
}

/** Noon Asia/Karachi for a calendar Y-M-D (avoids DST edge cases; PK has none). */
export function karachiDate(y: number, m: number, d: number): Date {
  // Asia/Karachi is UTC+5 year-round.
  return new Date(Date.UTC(y, m - 1, d, 7, 0, 0));
}

export function addKarachiDays(base: Date, days: number): Date {
  const { y, m, d } = karachiYmd(base);
  const utcNoon = Date.UTC(y, m - 1, d + days, 7, 0, 0);
  return new Date(utcNoon);
}

function parseAbsoluteDate(
  text: string,
  reference: Date,
): PromiseDateResult | null {
  const ref = karachiYmd(reference);

  // 20 December 2026 / December 20, 2026 / Dec 20
  const named =
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)(?:\s*,?\s*(\d{4}))?\b|\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{4}))?\b/i.exec(
      text,
    );
  if (named) {
    let day: number;
    let monthName: string;
    let year: number;
    if (named[1]) {
      day = Number(named[1]);
      monthName = named[2].toLowerCase();
      year = named[3] ? Number(named[3]) : ref.y;
    } else {
      monthName = named[4].toLowerCase();
      day = Number(named[5]);
      year = named[6] ? Number(named[6]) : ref.y;
    }
    const month = MONTHS[monthName];
    if (month == null || day < 1 || day > 31) return null;
    let date = karachiDate(year, month + 1, day);
    // If year omitted and date is clearly in the past (>30d), roll to next year.
    if (!named[3] && !named[6] && date.getTime() < reference.getTime() - 30 * 86400000) {
      date = karachiDate(year + 1, month + 1, day);
    }
    return { date, source: "absolute", rawMatch: named[0] };
  }

  // 20/12/2026 or 20-12-26 or 2026-12-20
  const numeric =
    /\b(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b|\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/.exec(
      text,
    );
  if (numeric) {
    let y: number;
    let m: number;
    let d: number;
    if (numeric[1]) {
      y = Number(numeric[1]);
      m = Number(numeric[2]);
      d = Number(numeric[3]);
    } else {
      d = Number(numeric[4]);
      m = Number(numeric[5]);
      const rawY = numeric[6];
      y = rawY
        ? Number(rawY.length === 2 ? `20${rawY}` : rawY)
        : ref.y;
    }
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    let date = karachiDate(y, m, d);
    if (!numeric[1] && !numeric[6] && date.getTime() < reference.getTime() - 30 * 86400000) {
      date = karachiDate(y + 1, m, d);
    }
    return { date, source: "absolute", rawMatch: numeric[0] };
  }

  return null;
}

function parseRelativeDate(
  text: string,
  reference: Date,
): PromiseDateResult | null {
  if (/\b(day after tomorrow|پرسوں)\b/i.test(text)) {
    return {
      date: addKarachiDays(reference, 2),
      source: "relative",
      rawMatch: "day after tomorrow",
    };
  }
  if (/\b(tomorrow|کل(?!\s*سے))\b/i.test(text)) {
    return {
      date: addKarachiDays(reference, 1),
      source: "relative",
      rawMatch: "tomorrow",
    };
  }
  if (/\b(next week|اگلے ہفتے|ایک ہفتے میں|in (a|one) week)\b/i.test(text)) {
    return {
      date: addKarachiDays(reference, 7),
      source: "relative",
      rawMatch: "next week",
    };
  }

  const inDays =
    /\bin\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+days?\b|(\d+|ایک|دو|تین|چار|پانچ|چھ|سات|آٹھ|نو|دس)\s*دن\s*(میں|بعد)/i.exec(
      text,
    );
  if (inDays) {
    const token = (inDays[1] || inDays[2] || "").toLowerCase();
    const map: Record<string, number> = {
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
      ten: 10,
      ایک: 1,
      دو: 2,
      تین: 3,
      چار: 4,
      پانچ: 5,
      چھ: 6,
      سات: 7,
      آٹھ: 8,
      نو: 9,
      دس: 10,
    };
    const days = map[token] ?? Number(token);
    if (!Number.isFinite(days) || days < 1 || days > 90) return null;
    return {
      date: addKarachiDays(reference, days),
      source: "relative",
      rawMatch: inDays[0],
    };
  }

  return null;
}

/**
 * Returns a promised repayment date only when the borrower made a clear commitment
 * with a concrete relative or absolute date. Vague language returns null.
 */
export function extractPromisedRepaymentDate(input: {
  referenceAt: Date;
  borrowerUtterances: string[];
  summaryText?: string | null;
  structuredDate?: Date | null;
}): PromiseDateResult | null {
  if (input.structuredDate && !Number.isNaN(input.structuredDate.getTime())) {
    return {
      date: input.structuredDate,
      source: "structured",
      rawMatch: input.structuredDate.toISOString(),
    };
  }

  const borrowerText = input.borrowerUtterances.filter(Boolean).join(" \n ");
  const combined = [borrowerText, input.summaryText || ""].filter(Boolean).join(" \n ");
  if (!combined.trim()) return null;

  // Prefer borrower words for commitment/vagueness; fall back to summary.
  const commitmentSource = borrowerText || combined;
  // Any clear hedging / vagueness means we do not treat this as a firm promise.
  if (VAGUE_PATTERNS.test(commitmentSource) || VAGUE_PATTERNS.test(combined)) {
    return null;
  }
  if (!COMMITMENT_PATTERNS.test(commitmentSource) && !COMMITMENT_PATTERNS.test(combined)) {
    // Relative/absolute date alone without payment commitment is not enough.
    return null;
  }

  const relative =
    parseRelativeDate(borrowerText, input.referenceAt) ||
    parseRelativeDate(combined, input.referenceAt);
  if (relative) return relative;

  const absolute =
    parseAbsoluteDate(borrowerText, input.referenceAt) ||
    parseAbsoluteDate(combined, input.referenceAt);
  if (absolute) return absolute;

  return null;
}
