import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import {
  MAX_AUTO_CALL_FREQUENCY_DAYS,
  MIN_AUTO_CALL_FREQUENCY_DAYS,
  updateBorrowerSchedule,
} from "@/lib/scheduling";

type Params = { params: Promise<{ id: string }> };

const scheduleSchema = z.object({
  enabled: z.boolean(),
  frequencyDays: z
    .number()
    .int()
    .min(MIN_AUTO_CALL_FREQUENCY_DAYS)
    .max(MAX_AUTO_CALL_FREQUENCY_DAYS)
    .optional()
    .nullable(),
});

export async function PATCH(req: Request, { params }: Params) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  try {
    const body = scheduleSchema.parse(await req.json());
    if (body.enabled && (body.frequencyDays == null || body.frequencyDays < 1)) {
      return NextResponse.json(
        { error: "frequencyDays is required when enabling automatic calls" },
        { status: 400 },
      );
    }

    const borrower = await updateBorrowerSchedule(user.id, id, {
      enabled: body.enabled,
      frequencyDays: body.frequencyDays,
    });

    return NextResponse.json({
      borrower: {
        id: borrower.id,
        autoCallEnabled: borrower.autoCallEnabled,
        autoCallFrequencyDays: borrower.autoCallFrequencyDays,
        nextScheduledCallAt: borrower.nextScheduledCallAt,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.flatten() }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : "Update failed";
    const status = message === "Borrower not found" ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
