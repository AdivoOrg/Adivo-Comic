"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";

const LAST_PATH_KEY = "adivo:last-path";
const EXCLUDED_PREFIXES = ["/auth", "/admin"];

export function isSafeInternalPath(value: string | null | undefined): value is string {
  if (!value) return false;
  if (!value.startsWith("/")) return false;
  if (value.startsWith("//")) return false;
  if (value.includes("\\")) return false;
  if (/[\s<>"]/u.test(value)) return false;
  return !EXCLUDED_PREFIXES.some((prefix) => value === prefix || value.startsWith(`${prefix}/`));
}

export function recordInAppPath(pathname: string): void {
  if (typeof window === "undefined") return;
  if (!isSafeInternalPath(pathname)) return;
  try {
    window.sessionStorage.setItem(LAST_PATH_KEY, pathname);
  } catch {
    window.sessionStorage.removeItem(LAST_PATH_KEY);
  }
}

export function lastInAppPath(): string {
  if (typeof window === "undefined") return "/";
  try {
    const stored = window.sessionStorage.getItem(LAST_PATH_KEY);
    return isSafeInternalPath(stored) ? stored : "/";
  } catch {
    return "/";
  }
}

export function useSafeBack(): () => void {
  const router = useRouter();
  return useCallback(() => {
    router.push(lastInAppPath());
  }, [router]);
}
