/**
 * Registration checks via the live Next.js HTTP server.
 * Expects the app listening on REGISTER_TEST_BASE_URL (default http://127.0.0.1:3000).
 */

import { prisma } from "../src/lib/db";
import { verifyPassword } from "../src/lib/auth";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const base = (process.env.REGISTER_TEST_BASE_URL || "http://127.0.0.1:3000").replace(
  /\/$/,
  "",
);

async function post(path: string, body: unknown, cookie?: string) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
    redirect: "manual",
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  const setCookie = res.headers.getSetCookie?.() || [];
  const legacy = res.headers.get("set-cookie");
  if (legacy && setCookie.length === 0) setCookie.push(legacy);
  return { status: res.status, json, setCookie };
}

function sessionCookie(setCookie: string[]) {
  const raw = setCookie.find((c) => c.startsWith("borrower_session="));
  if (!raw) return null;
  return raw.split(";")[0];
}

async function main() {
  const email = `owner-${Date.now()}@example.com`;
  const password = "StrongPass1";

  console.log("1) Reject weak password");
  const weak = await post("/api/auth/register", {
    name: "Owner",
    email,
    password: "short",
    confirmPassword: "short",
  });
  assert(weak.status === 400, `weak password status=${weak.status}`);

  console.log("2) Reject password mismatch");
  const mismatch = await post("/api/auth/register", {
    name: "Owner",
    email,
    password,
    confirmPassword: "DifferentPass1",
  });
  assert(mismatch.status === 400, `mismatch status=${mismatch.status}`);
  assert(mismatch.json.error === "password_mismatch", "expected password_mismatch");

  console.log("3) Reject invalid email");
  const badEmail = await post("/api/auth/register", {
    name: "Owner",
    email: "not-an-email",
    password,
    confirmPassword: password,
  });
  assert(badEmail.status === 400, `bad email status=${badEmail.status}`);

  console.log("4) Successful registration + session cookie");
  const ok = await post("/api/auth/register", {
    name: "New Owner",
    email,
    password,
    confirmPassword: password,
  });
  assert(ok.status === 200, `register status=${ok.status} ${JSON.stringify(ok.json)}`);
  const cookie = sessionCookie(ok.setCookie);
  assert(cookie, "expected borrower_session cookie after register");

  const user = await prisma.user.findUniqueOrThrow({
    where: { email },
    include: { settings: true },
  });
  assert(user.name === "New Owner", "name saved");
  assert(user.passwordHash !== password, "password must be hashed");
  assert(await verifyPassword(password, user.passwordHash), "hash verifies");
  assert(user.settings, "settings row created");

  console.log("5) Authenticated dashboard reachable with session");
  const dash = await fetch(`${base}/dashboard`, {
    headers: { cookie },
    redirect: "manual",
  });
  assert(
    dash.status === 200 || dash.status === 307 || dash.status === 302,
    `dashboard status=${dash.status}`,
  );
  // Middleware should not bounce to /login
  const location = dash.headers.get("location") || "";
  assert(!location.includes("/login"), "session must not redirect to login");

  console.log("6) Duplicate email rejected");
  const dup = await post("/api/auth/register", {
    name: "Other",
    email,
    password,
    confirmPassword: password,
  });
  assert(dup.status === 409, `duplicate status=${dup.status}`);

  console.log("7) Existing login still works");
  const login = await post("/api/auth/login", { email, password });
  assert(login.status === 200, `login status=${login.status}`);
  assert(sessionCookie(login.setCookie), "login sets session cookie");

  console.log("8) Owner isolation by userId");
  const otherEmail = `other-${Date.now()}@example.com`;
  const otherRes = await post("/api/auth/register", {
    name: "Other Owner",
    email: otherEmail,
    password,
    confirmPassword: password,
  });
  assert(otherRes.status === 200, "second owner registers");
  const other = await prisma.user.findUniqueOrThrow({ where: { email: otherEmail } });
  const borrower = await prisma.borrower.create({
    data: {
      userId: user.id,
      name: "Private Borrower",
      phoneNumber: "+923001110000",
      amountBorrowed: 1000,
      outstandingAmount: 1000,
    },
  });
  const leaked = await prisma.borrower.findFirst({
    where: { id: borrower.id, userId: other.id },
  });
  assert(leaked === null, "other owner must not see this borrower");

  const me = await fetch(`${base}/api/borrowers/${borrower.id}`, {
    headers: { cookie: sessionCookie(otherRes.setCookie) || "" },
  });
  assert(me.status === 404 || me.status === 401, `cross-owner access status=${me.status}`);

  await prisma.borrower.delete({ where: { id: borrower.id } });
  await prisma.settings.deleteMany({
    where: { userId: { in: [user.id, other.id] } },
  });
  await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } });

  console.log("All registration tests passed.");
}

main()
  .catch(async (error) => {
    console.error("Registration tests failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
