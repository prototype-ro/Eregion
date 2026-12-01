"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { api, ApiError, PATIENT_TIMEOUT_MS } from "@/lib/api";
import { refreshMe } from "@/lib/me";
import type { User } from "@/lib/types";
import { field } from "@/lib/ui";
import { SITE } from "@/lib/site";

const input = field.lg;

/** Where to go after signing in: the page the player came from, but only a page of this site. */
export function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/decks";
}

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const params = useSearchParams();
  const isRegister = mode === "register";
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const body = isRegister
        ? { email: data.get("email"), password: data.get("password"), displayName: data.get("displayName") }
        : { email: data.get("email"), password: data.get("password") };
      // The server answers with the user and sets the httpOnly login cookie itself.
      await api<User>(isRegister ? "/api/auth/register" : "/api/auth/login", {
        method: "POST",
        body,
        timeoutMs: PATIENT_TIMEOUT_MS,
      });
      refreshMe();
      router.push(safeNext(params.get("next")));
    } catch (err) {
      if (err instanceof ApiError) {
        const problems = err.fields ?? {};
        setFields(problems);
        // Field problems are shown under their fields, so the general message only appears when there are none.
        setError(Object.keys(problems).length ? null : err.message);
        const first = ["displayName", "email", "password"].find((name) => problems[name]);
        if (first) requestAnimationFrame(() => document.getElementById(first)?.focus());
      } else {
        setError("Something went wrong. Try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex w-full max-w-[460px] flex-col gap-5">
      {isRegister && (
        <div className="flex flex-col gap-2">
          <label htmlFor="displayName" className="text-sm text-muted">
            Display name
          </label>
          <input
            id="displayName"
            name="displayName"
            autoComplete="nickname"
            required
            aria-invalid={fields.displayName ? true : undefined}
            aria-describedby={fields.displayName ? "displayName-error" : undefined}
            className={input}
          />
          {fields.displayName && <p id="displayName-error" className="text-sm text-danger">{fields.displayName}</p>}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <label htmlFor="email" className="text-sm text-muted">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          aria-invalid={fields.email ? true : undefined}
          aria-describedby={fields.email ? "email-error" : undefined}
          className={input}
        />
        {fields.email && <p id="email-error" className="text-sm text-danger">{fields.email}</p>}
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="password" className="text-sm text-muted">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete={isRegister ? "new-password" : "current-password"}
          required
          aria-invalid={fields.password ? true : undefined}
          aria-describedby={fields.password ? "password-error" : isRegister ? "password-hint" : undefined}
          className={input}
        />
        {isRegister && !fields.password && <p id="password-hint" className="text-sm text-muted">At least 10 characters, and not a common password.</p>}
        {!isRegister && (
          <Link href="/forgot-password" className="inline-flex min-h-9 [@media(pointer:coarse)]:min-h-11 items-center self-start text-sm text-muted underline underline-offset-4 hover:text-ink">
            Forgot your password?
          </Link>
        )}
        {fields.password && <p id="password-error" className="text-sm text-danger">{fields.password}</p>}
      </div>

      {error && (
        <p role="alert" className="rounded-2xl border border-danger-line bg-danger/10 px-4 py-3 text-sm text-ink">
          {error}
        </p>
      )}

      {isRegister && (
        <p className="text-sm text-muted">
          By creating an account you agree to the{" "}
          <Link href="/terms" className="text-ink underline underline-offset-4">Terms</Link> and confirm you are{" "}
          {SITE.minimumAge} or older. How your data is used:{" "}
          <Link href="/privacy" className="text-ink underline underline-offset-4">Privacy</Link>.
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="press min-h-14 rounded-full bg-accent px-8 text-base font-bold text-on-accent disabled:opacity-60"
      >
        {busy ? "Working" : isRegister ? "Create account" : "Sign in"}
      </button>

      <p className="text-sm text-muted">
        {isRegister ? "Already have an account? " : "New here? "}
        <Link href={isRegister ? "/login" : "/register"} className="text-ink underline underline-offset-4">
          {isRegister ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </form>
  );
}
