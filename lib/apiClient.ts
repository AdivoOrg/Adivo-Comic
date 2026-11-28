import { auth } from "@/lib/firebase";
import { getIdToken } from "firebase/auth";

export class ApiError extends Error {
  code: string;
  status: number;
  retryAfter: number | null;

  constructor(code: string, message: string, status: number, retryAfter: number | null) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("accept", "application/json");
  if (init?.body) headers.set("content-type", "application/json");
  const user = auth.currentUser;
  if (user) {
    try {
      const token = await getIdToken(user);
      headers.set("authorization", `Bearer ${token}`);
    } catch {
      headers.delete("authorization");
    }
  }
  const response = await fetch(path, { ...init, headers });
  const retryHeader = response.headers.get("retry-after");
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = payload?.error;
    throw new ApiError(
      error?.code ?? "request_failed",
      error?.message ?? "Something went wrong.",
      response.status,
      retryHeader ? Number(retryHeader) : null
    );
  }
  return payload as T;
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path, { method: "GET" });
}

export function apiPost<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: JSON.stringify(body) });
}

export function apiPut<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "PUT", body: JSON.stringify(body) });
}

export function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}

export function apiDelete<T>(path: string): Promise<T> {
  return request<T>(path, { method: "DELETE" });
}
