"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, PhoneCall } from "lucide-react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button, Card, Input, Label } from "@/components/ui";
import { useLocaleDictionary } from "@/i18n/client";

export default function RegisterPage() {
  const router = useRouter();
  const { locale, t, dir } = useLocaleDictionary();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function clientValidate() {
    if (!name.trim() || !email.trim() || !password || !confirmPassword) {
      return t.register.errorRequired;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return t.register.errorInvalidEmail;
    }
    if (password.length < 8) {
      return t.register.errorWeakPassword;
    }
    if (password !== confirmPassword) {
      return t.register.errorPasswordMismatch;
    }
    return null;
  }

  function mapServerError(code: unknown) {
    switch (code) {
      case "email_taken":
        return t.register.errorEmailTaken;
      case "password_mismatch":
        return t.register.errorPasswordMismatch;
      case "weak_password":
        return t.register.errorWeakPassword;
      case "invalid_email":
        return t.register.errorInvalidEmail;
      case "rate_limited":
        return t.register.errorRateLimited;
      case "invalid_input":
        return t.register.errorRequired;
      default:
        return t.register.errorGeneric;
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const clientError = clientValidate();
    if (clientError) {
      setError(clientError);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          password,
          confirmPassword,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(mapServerError(body.error));
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError(t.register.errorGeneric);
    } finally {
      setLoading(false);
    }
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
            {t.register.title}
          </h2>
          <p className="mb-5 text-sm text-ink-600">{t.register.subtitle}</p>
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div>
              <Label htmlFor="name">{t.register.name}</Label>
              <Input
                id="name"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="email">{t.register.email}</Label>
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
              <Label htmlFor="password">{t.register.password}</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  dir="ltr"
                  className="pe-11"
                />
                <button
                  type="button"
                  className="absolute inset-y-0 end-0 flex items-center px-3 text-ink-500 hover:text-ink-800"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={
                    showPassword ? t.register.hidePassword : t.register.showPassword
                  }
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              <p className="mt-1 text-xs text-ink-500">{t.register.passwordHint}</p>
            </div>
            <div>
              <Label htmlFor="confirmPassword">{t.register.confirmPassword}</Label>
              <div className="relative">
                <Input
                  id="confirmPassword"
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  dir="ltr"
                  className="pe-11"
                />
                <button
                  type="button"
                  className="absolute inset-y-0 end-0 flex items-center px-3 text-ink-500 hover:text-ink-800"
                  onClick={() => setShowConfirm((v) => !v)}
                  aria-label={
                    showConfirm ? t.register.hidePassword : t.register.showPassword
                  }
                >
                  {showConfirm ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
            {error && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? t.register.submitting : t.register.submit}
            </Button>
          </form>
          <p className="mt-5 text-center text-sm text-ink-600">
            {t.register.hasAccount}{" "}
            <Link
              href="/login"
              className="font-semibold text-brand-700 hover:text-brand-800"
            >
              {t.register.loginLink}
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}
