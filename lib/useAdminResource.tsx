"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface AdminResource<T> {
  ready: boolean;
  busy: boolean;
  error: string | null;
  data: T | null;
  reload: () => void;
}

interface ResourceState<T> {
  key: string;
  tick: number;
  ready: boolean;
  error: string | null;
  data: T | null;
}

export function useAdminResource<T>(key: string, loader: () => Promise<T>): AdminResource<T> {
  const loaderRef = useRef(loader);
  const [state, setState] = useState<ResourceState<T>>({
    key,
    tick: 0,
    ready: false,
    error: null,
    data: null
  });
  const [bump, setBump] = useState(0);

  useEffect(() => {
    loaderRef.current = loader;
  });

  useEffect(() => {
    let cancelled = false;
    loaderRef
      .current()
      .then((data) => {
        if (!cancelled) setState({ key, tick: bump, ready: true, error: null, data });
      })
      .catch((caught: Error) => {
        if (!cancelled) {
          setState((current) => ({
            key,
            tick: bump,
            ready: true,
            error: caught.message || "Request failed.",
            data: current.data
          }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [key, bump]);

  const reload = useCallback(() => setBump((current) => current + 1), []);
  const stale = state.key !== key || state.tick !== bump;

  return {
    ready: state.ready && !stale,
    busy: stale,
    error: stale ? null : state.error,
    data: state.data,
    reload
  };
}

export function useAdminAction() {
  const [pending, setPending] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  const run = useCallback(async (id: string, action: () => Promise<unknown>) => {
    setPending(id);
    setMessage(null);
    try {
      await action();
      setMessage({ text: "Saved.", tone: "ok" });
      return true;
    } catch (caught) {
      const error = caught as { message?: string };
      setMessage({ text: error.message ?? "Request failed.", tone: "error" });
      return false;
    } finally {
      setPending(null);
    }
  }, []);

  const clearMessage = useCallback(() => setMessage(null), []);
  return { pending, message, run, clearMessage };
}

export function AdminFeedback({
  message,
  onDismiss
}: {
  message: { text: string; tone: "ok" | "error" } | null;
  onDismiss: () => void;
}) {
  if (!message) return null;
  return (
    <div className="admin-feedback" data-tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>
      <span>{message.text}</span>
      <button className="icon-btn icon-btn-plain" type="button" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}
