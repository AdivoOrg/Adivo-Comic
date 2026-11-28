"use client";

import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getIdToken,
  onIdTokenChanged,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  linkWithCredential,
  signOut,
  type User
} from "firebase/auth";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { auth, startAnalytics } from "@/lib/firebase";
import type { SessionInfo } from "@/lib/types";

interface AuthContextValue {
  user: User | null;
  session: SessionInfo;
  ready: boolean;
  pendingGoogleEmail: string | null;
  signInEmail: (email: string, password: string) => Promise<void>;
  signUpEmail: (email: string, password: string) => Promise<void>;
  signInGoogle: () => Promise<void>;
  resolveGoogleConflict: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const googleProvider = new GoogleAuthProvider();

let pendingCredential: import("firebase/auth").OAuthCredential | null = null;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<SessionInfo["role"]>("guest");
  const [ready, setReady] = useState(false);
  const [pendingGoogleEmail, setPendingGoogleEmail] = useState<string | null>(null);

  useEffect(() => {
    startAnalytics();
  }, []);

  const refreshRole = useCallback(async (current: User | null) => {
    if (!current) {
      setRole("guest");
      return;
    }
    try {
      const token = await getIdToken(current);
      const response = await fetch("/api/me", {
        headers: { authorization: `Bearer ${token}` }
      });
      if (!response.ok) {
        setRole("user");
        return;
      }
      const payload = (await response.json()) as SessionInfo;
      setRole(payload.role === "admin" ? "admin" : "user");
    } catch {
      setRole("user");
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onIdTokenChanged(auth, (current) => {
      setUser(current);
      void refreshRole(current);
      if (!current) setPendingGoogleEmail(null);
      setReady(true);
    });
    return unsubscribe;
  }, [refreshRole]);

  const signInEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email, password);
  }, []);

  const signUpEmail = useCallback(async (email: string, password: string) => {
    await createUserWithEmailAndPassword(auth, email, password);
  }, []);

  const signInGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      if (code === "auth/account-exists-with-different-credential") {
        const credential = GoogleAuthProvider.credentialFromError(
          error as Parameters<typeof GoogleAuthProvider.credentialFromError>[0]
        );
        pendingCredential = credential;
        setPendingGoogleEmail((error as { email?: string }).email ?? null);
        return;
      }
      throw error;
    }
  }, []);

  const resolveGoogleConflict = useCallback(async () => {
    if (!pendingCredential) return;
    const current = auth.currentUser;
    if (current) {
      try {
        await linkWithCredential(current, pendingCredential);
      } catch (error) {
        const code = (error as { code?: string }).code ?? "";
        if (code !== "auth/provider-already-linked") throw error;
      }
    } else {
      await signInWithCredential(auth, pendingCredential);
    }
    pendingCredential = null;
    setPendingGoogleEmail(null);
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email);
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session: { uid: user?.uid ?? null, role },
      ready,
      pendingGoogleEmail,
      signInEmail,
      signUpEmail,
      signInGoogle,
      resolveGoogleConflict,
      resetPassword,
      signOutUser
    }),
    [user, role, ready, pendingGoogleEmail, signInEmail, signUpEmail, signInGoogle, resolveGoogleConflict, resetPassword, signOutUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
