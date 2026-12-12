"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { PhoneCall } from "lucide-react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button, Card, Input, Label } from "@/components/ui";
import { useLocaleDictionary } from "@/i18n/client";

export default function LoginPage() {
  const router = useRouter();
  const { locale, t, dir } = useLocaleDictionary();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    setLoading(false);
    if (!res.ok) {
      setError(t.login.error);
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <div
      className="flex min-h-screen items-center justify-center bg-mesh-light px-4 py-10"
      dir={dir}
    >
      <div className="absolute end-4 top-4 md:end-6 md:top-6">
        <LanguageSwitcher locale={locale} />
      </div>
      <div className="w-full max-w-md animate-fade-up">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-700 text-white shadow-soft">
            <PhoneCall className="h-7 w-7" />
          </div>
          <h1 className="font-display text-3xl font-semibold text-ink-950">
            {t.appName}
          </h1>
          <p className="mt-2 text-sm text-ink-600">{t.tagline}</p>
        </div>
        <Card>
          <h2 className="mb-1 font-display text-xl font-semibold text-ink-950">
            {t.login.title}
          </h2>
          <p className="mb-5 text-sm text-ink-600">{t.login.subtitle}</p>
          <form onSubmit={onSubmit} className="space-y-4">
            <div>
              <Label htmlFor="email">{t.login.email}</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                dir="ltr"
                className="font-mono"
              />
            </div>
            <div>
              <Label htmlFor="password">{t.login.password}</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                dir="ltr"
              />
            </div>
            {error && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? t.login.submitting : t.login.submit}
            </Button>
          </form>
          <p className="mt-5 text-center text-sm text-ink-600">
            {t.login.noAccount}{" "}
            <Link
              href="/register"
              className="font-semibold text-brand-700 hover:text-brand-800"
            >
              {t.login.signUpLink}
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}
