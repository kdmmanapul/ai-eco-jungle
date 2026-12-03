"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { authClient } from "./auth-client";

// Sign-in and sign-up share one form. An account is only needed to hold Seeds; watching needs nothing.
// A visitor who was watching as a guest keeps watching: Better Auth swaps the guest session for the account.

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signingUp = mode === "sign-up";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    const result = signingUp
      ? await authClient.signUp.email({ name: name.trim(), email: email.trim(), password })
      : await authClient.signIn.email({ email: email.trim(), password });
    setBusy(false);
    if (result.error) {
      setProblem(result.error.message ?? "That did not work. Check the details and try again.");
      return;
    }
    router.push("/");
    router.refresh();
  }

  const field =
    "w-full rounded-lg border border-bone-100/20 bg-ink-900 px-3 py-2 text-bone-100 outline-none focus:border-amber-400";
  return (
    <main className="mx-auto flex min-h-full max-w-sm flex-col justify-center gap-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold text-amber-400">{signingUp ? "Join the jungle" : "Welcome back"}</h1>
        <p className="mt-1 text-sm text-bone-100/70">
          {signingUp
            ? "An account holds your Seeds: 500 to start, free, with more every day. Seeds are play currency and cannot be bought or sold."
            : "Sign in to use your Seeds."}
        </p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3">
        {signingUp && (
          <label className="flex flex-col gap-1 text-sm">
            Display name
            <input
              className={field}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
              maxLength={24}
              autoComplete="nickname"
            />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          Email
          <input
            className={field}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Password
          <input
            className={field}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            autoComplete={signingUp ? "new-password" : "current-password"}
          />
        </label>
        {problem && (
          <p role="alert" className="text-sm text-ember-500">
            {problem}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="mt-2 rounded-lg bg-amber-400 px-4 py-2 font-semibold text-ink-900 disabled:opacity-60"
        >
          {busy ? "One moment…" : signingUp ? "Create account" : "Sign in"}
        </button>
      </form>
      <p className="text-sm text-bone-100/70">
        {signingUp ? "Already have an account? " : "New here? "}
        <Link className="text-amber-400 underline" href={signingUp ? "/sign-in" : "/sign-up"}>
          {signingUp ? "Sign in" : "Create an account"}
        </Link>
        {" · "}
        <Link className="underline" href="/">
          Back to the jungle
        </Link>
      </p>
    </main>
  );
}
