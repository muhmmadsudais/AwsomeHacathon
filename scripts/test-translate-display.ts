import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { hashPassword } from "../src/lib/auth";
import { prisma } from "../src/lib/db";
import { presentCallForLocale } from "../src/lib/translate";

function sourceHash(call: {
  summaryHeadline: string | null;
  summary: string | null;
  borrowerResponse: string | null;
  transcript: string | null;
}) {
  return createHash("sha256")
    .update(
      [call.summaryHeadline, call.summary, call.borrowerResponse, call.transcript]
        .map((p) => p || "")
        .join("\u0000"),
    )
    .digest("hex")
    .slice(0, 32);
}

async function main() {
  process.env.TRANSLATE_PROVIDER = "none";
  delete process.env.TRANSLATE_API_KEY;
  delete process.env.TRANSLATE_API_URL;

  const email = `translate-${Date.now()}@example.com`;
  const user = await prisma.user.create({
    data: {
      name: "Translate Tester",
      email,
      passwordHash: await hashPassword("password123"),
    },
  });
  const borrower = await prisma.borrower.create({
    data: {
      userId: user.id,
      name: "Sara",
      phoneNumber: "+923009998877",
      amountBorrowed: 5000,
      outstandingAmount: 5000,
    },
  });
  const call = await prisma.call.create({
    data: {
      borrowerId: borrower.id,
      providerCallId: `session_tr_${Date.now()}`,
      status: "COMPLETED",
      summary: "Borrower promised to pay PKR 5000 next week.",
      summaryHeadline: "Payment promised next week",
      borrowerResponse: "I will pay next week.",
      transcript: JSON.stringify([
        { speaker: "agent", text: "When can you pay?" },
        { speaker: "caller", text: "I will pay next week." },
      ]),
    },
  });

  console.log("1) English locale returns originals");
  const en = await presentCallForLocale(call, "en");
  assert.equal(en.summary, call.summary);
  assert.equal(en.summaryHeadline, call.summaryHeadline);

  console.log("2) Urdu without provider keeps originals + pending note");
  const ur = await presentCallForLocale(call, "ur");
  assert.equal(ur.summary, call.summary);
  assert.equal(ur.translationPending, true);

  console.log("3) Cached Urdu is used when present");
  await prisma.call.update({
    where: { id: call.id },
    data: {
      summaryUr: "قرض دار نے اگلے ہفتے ادائیگی کا وعدہ کیا۔",
      summaryHeadlineUr: "اگلے ہفتے ادائیگی کا وعدہ",
      borrowerResponseUr: "میں اگلے ہفتے ادا کر دوں گا۔",
      transcriptUr: JSON.stringify([
        { speaker: "agent", text: "آپ کب ادا کر سکتے ہیں؟" },
        { speaker: "caller", text: "میں اگلے ہفتے ادا کر دوں گا۔" },
      ]),
      translationSourceHash: sourceHash(call),
    },
  });
  const cached = await prisma.call.findUniqueOrThrow({ where: { id: call.id } });
  const urCached = await presentCallForLocale(cached, "ur");
  assert.match(urCached.summary || "", /وعدہ/);
  assert.match(urCached.summaryHeadline || "", /ادائیگی/);
  assert.equal(Boolean(urCached.transcript[1]?.text.includes("ہفتے")), true);

  console.log("4) Profile must not break when translation fails");
  process.env.TRANSLATE_PROVIDER = "google";
  process.env.TRANSLATE_API_KEY = "invalid-key-for-test";
  await prisma.call.update({
    where: { id: call.id },
    data: {
      summaryUr: null,
      summaryHeadlineUr: null,
      borrowerResponseUr: null,
      transcriptUr: null,
      translationSourceHash: null,
    },
  });
  const failed = await presentCallForLocale(
    await prisma.call.findUniqueOrThrow({ where: { id: call.id } }),
    "ur",
  );
  assert.equal(failed.summary, call.summary);
  assert.equal(failed.translationFailed, true);

  await prisma.call.delete({ where: { id: call.id } });
  await prisma.borrower.delete({ where: { id: borrower.id } });
  await prisma.user.delete({ where: { id: user.id } });

  console.log("All translation display tests passed.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
