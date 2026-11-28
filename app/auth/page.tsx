"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { lastInAppPath, useSafeBack } from "@/lib/useSafeBack";
import { useAuth } from "@/lib/useAuth";

type Mode = "signin" | "register";

function firebaseMessage(code: string): string {
  switch (code) {
    case "auth/invalid-email":
      return "Enter a valid email address.";
    case "auth/weak-password":
      return "Use a password with at least 6 characters.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Email or password is incorrect.";
    case "auth/email-already-in-use":
      return "That email already has an account. Sign in instead.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a moment and try again.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Google sign-in was cancelled.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized for Google sign-in yet.";
    case "auth/operation-not-allowed":
      return "That sign-in method is not enabled yet.";
    default:
      return "Something went wrong. Try again.";
  }
}

export default function AuthPage() {
  const router = useRouter();
  const goBack = useSafeBack();
  const {
    user,
    ready,
    pendingGoogleEmail,
    signInEmail,
    signUpEmail,
    signInGoogle,
    resolveGoogleConflict,
    resetPassword
  } = useAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const redirectTarget = useRef<string | null>(null);

  useEffect(() => {
    if (!ready || !user) return;
    if (redirectTarget.current) return;
    redirectTarget.current = lastInAppPath();
    router.replace(redirectTarget.current);
  }, [ready, user, router]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const target = email.trim();
    try {
      if (mode === "signin") {
        await signInEmail(target, password);
        if (pendingGoogleEmail) {
          try {
            await resolveGoogleConflict();
            setNotice("Google sign-in linked to this account.");
          } catch {
            setNotice("Signed in. Google linking was skipped.");
          }
        }
      } else {
        await signUpEmail(target, password);
      }
      router.replace(lastInAppPath());
    } catch (caught) {
      const code = (caught as { code?: string }).code ?? "";
      if (mode === "signin" && (code === "auth/user-not-found" || code === "auth/invalid-credential")) {
        setMode("register");
        setNotice("No account matched those details. Create one below to continue.");
      } else if (mode === "register" && code === "auth/email-already-in-use") {
        setMode("signin");
        setNotice("That email already has an account. Sign in instead.");
      } else {
        setError(firebaseMessage(code));
      }
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await signInGoogle();
      router.replace(lastInAppPath());
    } catch (caught) {
      setError(firebaseMessage((caught as { code?: string }).code ?? ""));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    const target = email.trim();
    if (!target) {
      setError("Enter your email above first, then choose Reset password.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await resetPassword(target);
      setNotice(`Password reset email sent to ${target}.`);
    } catch (caught) {
      setError(firebaseMessage((caught as { code?: string }).code ?? ""));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-panel">
        <div className="auth-wordmark">
          <Image src="/wordmark.png" alt="Adivo Comic" width={196} height={50} priority />
        </div>
        <div className="auth-mode" role="tablist" aria-label="Authentication mode">
          <button
            role="tab"
            type="button"
            aria-selected={mode === "signin"}
            data-active={mode === "signin"}
            onClick={() => {
              setMode("signin");
              setError(null);
              setNotice(null);
            }}
          >
            Sign In
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={mode === "register"}
            data-active={mode === "register"}
            onClick={() => {
              setMode("register");
              setError(null);
              setNotice(null);
            }}
          >
            Create Account
          </button>
        </div>
        {error ? (
          <div className="auth-error" role="alert">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div className="auth-notice" role="status">
            {notice}
          </div>
        ) : null}
        {pendingGoogleEmail ? (
          <div className="auth-notice auth-notice-warning" role="alert">
            {pendingGoogleEmail} is already linked to another sign-in method. Sign in with that
            method below to link your Google account automatically.
            {user ? (
              <span className="auth-notice-actions">
                <button
                  className="btn btn-secondary btn-sm"
                  type="button"
                  disabled={busy}
                  onClick={() => void resolveGoogleConflict()}
                >
                  Link and continue
                </button>
              </span>
            ) : null}
          </div>
        ) : null}
        <form className="auth-form" onSubmit={submit}>
          <div>
            <label className="label" htmlFor="auth-email">
              Email
            </label>
            <input
              id="auth-email"
              className="input"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
            />
          </div>
          <div>
            <label className="label" htmlFor="auth-password">
              Password
            </label>
            <input
              id="auth-password"
              className="input"
              type="password"
              required
              minLength={6}
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 6 characters"
            />
          </div>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {mode === "signin" ? "Sign In" : "Create Account"}
          </button>
        </form>
        <div className="auth-divider">
          <span>or</span>
        </div>
        <button className="btn-google" type="button" onClick={() => void google()} disabled={busy}>
          <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
            <path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
          </svg>
          Continue with Google
        </button>
        <div className="auth-foot">
          <button className="auth-link" type="button" onClick={() => void reset()} disabled={busy}>
            Reset Password
          </button>
          <button className="auth-link" type="button" onClick={goBack}>
            Back
          </button>
        </div>
      </div>
    </div>
  );
}
