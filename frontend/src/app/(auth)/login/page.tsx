"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { BrandLockup, SundewMark } from "@/components/brand";
import { Button, Spinner } from "@/components/ui/button";
import { ErrorBanner, Field, Input } from "@/components/ui/field";

type Mode = "login" | "register";

export default function LoginPage(): JSX.Element {
  const { login, register, loading } = useAuth();
  const router = useRouter();

  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (mode === "register" && password !== passwordConfirm) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (mode === "login") {
        await login(email, password);
      } else {
        await register(email, password);
      }
      router.push("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-ink-muted">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return (
    <div className="grid min-h-screen bg-canvas lg:grid-cols-[1.05fr_1fr]">
      {/* Botanical peat panel */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-side p-12 lg:flex xl:p-16">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(100%_80%_at_85%_0%,rgb(var(--dew)/0.2),transparent_55%),radial-gradient(85%_70%_at_0%_100%,rgb(var(--brand)/0.28),transparent_62%)]" />
        <div className="pointer-events-none absolute -right-24 top-20 h-[26rem] w-[26rem] rounded-full border border-dew/15" />
        <div className="pointer-events-none absolute -right-10 top-36 h-[20rem] w-[20rem] rounded-full border border-side-ink/10" />
        <SundewMark className="pointer-events-none absolute -bottom-8 -right-6 h-[23rem] w-[23rem] opacity-25" />

        <div className="relative">
          <BrandLockup
            markClassName="h-9 w-9 text-dew"
            wordmarkClassName="text-[1.9rem] text-side-ink"
            tagline="personal finance"
            className="text-side-ink"
          />
        </div>

        <div className="relative max-w-md">
          <p className="font-display text-5xl font-semibold leading-[1.06] tracking-[-0.035em] text-side-ink xl:text-6xl">
            Money, gathered slowly.
          </p>
          <p className="mt-5 max-w-sm text-[15px] leading-relaxed text-side-soft">
            A double-entry ledger for the long season. See what is available, what is owed, and
            where every movement settles.
          </p>
        </div>

        <div className="relative flex items-center gap-3 text-sm text-side-soft">
          <span className="h-1.5 w-1.5 rounded-full bg-dew" />
          <span>Double-entry bookkeeping, kept close.</span>
        </div>
      </aside>

      {/* Form panel */}
      <main className="flex flex-col items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-[26rem]">
          <div className="mb-8 lg:hidden">
            <BrandLockup
              markClassName="h-8 w-8 text-brand"
              wordmarkClassName="text-2xl text-ink"
              tagline="personal finance"
            />
          </div>

          <p className="text-[13px] font-medium text-dew-deep">
            {mode === "login" ? "Welcome back" : "A fresh page"}
          </p>
          <h1 className="mt-1.5 font-display text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">
            {mode === "login" ? "Step into Sundew." : "Begin with Sundew."}
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-ink-soft">
            {mode === "login"
              ? "Sign in to see your balances, budgets and the path between them."
              : "One account, double-entry clarity, and a home for every movement."}
          </p>

          <div className="mt-7 rounded-3xl border border-line bg-surface p-6 shadow-bog sm:p-7">
            <div className="mb-6 grid grid-cols-2 gap-1 rounded-full bg-surface-2 p-1">
              <button
                type="button"
                onClick={() => switchMode("login")}
                aria-pressed={mode === "login"}
                className={`rounded-full px-3 py-2 text-sm font-medium transition ${
                  mode === "login"
                    ? "bg-surface text-ink shadow-sm"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => switchMode("register")}
                aria-pressed={mode === "register"}
                className={`rounded-full px-3 py-2 text-sm font-medium transition ${
                  mode === "register"
                    ? "bg-surface text-ink shadow-sm"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                Create account
              </button>
            </div>

            <form className="space-y-4" onSubmit={handleSubmit}>
              <Field label="Email" htmlFor="email">
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </Field>
              <Field label="Password" htmlFor="password">
                <Input
                  id="password"
                  type="password"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  required
                  minLength={8}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </Field>
              {mode === "register" ? (
                <Field label="Confirm password" htmlFor="password_confirm">
                  <Input
                    id="password_confirm"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={passwordConfirm}
                    onChange={(event) => setPasswordConfirm(event.target.value)}
                  />
                </Field>
              ) : null}

              <ErrorBanner message={error} />

              <Button type="submit" loading={submitting} className="w-full">
                {mode === "login" ? "Sign in" : "Create account"}
              </Button>
            </form>
          </div>

          <p className="mt-5 text-center text-xs leading-relaxed text-ink-muted">
            Your data stays in your PocketBase instance. Back it up whenever you like.
          </p>
        </div>
      </main>
    </div>
  );
}
