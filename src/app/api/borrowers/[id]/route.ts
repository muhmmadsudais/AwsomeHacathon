import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { normalizePakistaniPhone } from "@/lib/utils";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const borrower = await prisma.borrower.findFirst({
    where: { id, userId: user.id, deletedAt: null },
    include: {
      calls: { orderBy: { createdAt: "desc" } },
    },
  });

  if (!borrower) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ borrower });
}

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  phoneNumber: z.string().min(10).max(20).optional(),
  amountBorrowed: z.coerce.number().positive().max(100_000_000).optional(),
  outstandingAmount: z.coerce.number().min(0).max(100_000_000).optional(),
  expectedRepaymentDate: z.string().nullable().optional(),
  initialContextText: z.string().max(4000).nullable().optional(),
  nextFollowUpAt: z.string().nullable().optional(),
  currentStatus: z
    .enum([
      "AWAITING_FIRST_CALL",
      "CONTACTED_PROMISED",
      "REQUESTED_MORE_TIME",
      "PAYMENT_NOT_RECEIVED",
      "REPAYMENT_COMPLETED",
      "DISPUTED_AMOUNT",
      "UNABLE_TO_REACH",
      "ESCALATED_FOR_REVIEW",
    ])
    .optional(),
});

export async function PATCH(req: Request, { params }: Params) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const existing = await prisma.borrower.findFirst({
    where: { id, userId: user.id, deletedAt: null },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const body = patchSchema.parse(await req.json());

    let phoneNumber: string | undefined;
    if (body.phoneNumber !== undefined) {
      const normalized = normalizePakistaniPhone(body.phoneNumber);
      if (!normalized) {
        return NextResponse.json({ error: "Invalid phone number" }, { status: 400 });
      }
      phoneNumber = normalized;
    }

    const expected =
      body.expectedRepaymentDate === undefined
        ? undefined
        : body.expectedRepaymentDate
          ? new Date(body.expectedRepaymentDate)
          : null;

    const shouldStopAutoCalls =
      body.currentStatus === "REPAYMENT_COMPLETED" ||
      body.currentStatus === "DISPUTED_AMOUNT" ||
      body.currentStatus === "ESCALATED_FOR_REVIEW" ||
      (body.outstandingAmount !== undefined && body.outstandingAmount <= 0);

    const borrower = await prisma.borrower.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(phoneNumber !== undefined ? { phoneNumber } : {}),
        ...(body.amountBorrowed !== undefined
          ? { amountBorrowed: body.amountBorrowed }
          : {}),
        ...(body.outstandingAmount !== undefined
          ? { outstandingAmount: body.outstandingAmount }
          : {}),
        ...(expected !== undefined
          ? {
              expectedRepaymentDate:
                expected && !Number.isNaN(expected.getTime()) ? expected : null,
            }
          : {}),
        ...(body.initialContextText !== undefined
          ? { initialContextText: body.initialContextText?.trim() || null }
          : {}),
        ...(body.nextFollowUpAt !== undefined
          ? {
              nextFollowUpAt: body.nextFollowUpAt
                ? new Date(body.nextFollowUpAt)
                : null,
            }
          : {}),
        ...(body.currentStatus ? { currentStatus: body.currentStatus } : {}),
        ...(shouldStopAutoCalls
          ? {
              autoCallEnabled: false,
              nextScheduledCallAt: null,
              autoCallInFlight: false,
            }
          : {}),
      },
    });
    return NextResponse.json({ borrower });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.flatten() }, { status: 400 });
    }
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const existing = await prisma.borrower.findFirst({
    where: { id, userId: user.id, deletedAt: null },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await prisma.borrower.update({
    where: { id },
    data: { deletedAt: new Date() },
  });

  return NextResponse.json({ ok: true });
}
