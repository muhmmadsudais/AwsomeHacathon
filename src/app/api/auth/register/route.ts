import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { createSession, hashPassword } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { clientIpFromRequest, rateLimit } from "@/lib/rate-limit";

const schema = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(254),
    password: z.string().min(8).max(128),
    confirmPassword: z.string().min(8).max(128),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "password_mismatch",
    path: ["confirmPassword"],
  });

export async function POST(req: Request) {
  const ip = clientIpFromRequest(req);
  const limited = rateLimit({
    key: `register:${ip}`,
    limit: 8,
    windowMs: 15 * 60 * 1000,
  });
  if (!limited.ok) {
    return NextResponse.json(
      { error: "rate_limited", retryAfterSec: limited.retryAfterSec },
      {
        status: 429,
        headers: { "Retry-After": String(limited.retryAfterSec) },
      },
    );
  }

  try {
    const body = schema.parse(await req.json());
    const email = body.email.toLowerCase();

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json({ error: "email_taken" }, { status: 409 });
    }

    const passwordHash = await hashPassword(body.password);
    const defaultVoice =
      process.env.UPLIFT_DEFAULT_VOICE_ID || "helpdesk-agent";

    const user = await prisma.user.create({
      data: {
        name: body.name,
        email,
        passwordHash,
        settings: {
          create: {
            selectedLanguage: "en",
            selectedVoiceId: defaultVoice,
            businessName: body.name,
          },
        },
      },
    });

    await createSession({ id: user.id, email: user.email, name: user.name });

    return NextResponse.json({
      ok: true,
      user: { id: user.id, name: user.name, email: user.email },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      const mismatch = error.issues.some((i) => i.message === "password_mismatch");
      if (mismatch) {
        return NextResponse.json({ error: "password_mismatch" }, { status: 400 });
      }
      const passwordIssue = error.issues.some((i) => i.path.includes("password"));
      if (passwordIssue) {
        return NextResponse.json({ error: "weak_password" }, { status: 400 });
      }
      const emailIssue = error.issues.some((i) => i.path.includes("email"));
      if (emailIssue) {
        return NextResponse.json({ error: "invalid_email" }, { status: 400 });
      }
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return NextResponse.json({ error: "email_taken" }, { status: 409 });
    }

    console.error("Registration failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "register_failed" }, { status: 500 });
  }
}
