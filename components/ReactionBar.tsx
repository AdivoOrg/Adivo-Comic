"use client";

import { useEffect, useRef, useState } from "react";
import { apiGet, apiPost, ApiError } from "@/lib/apiClient";
import { useAuth } from "@/lib/useAuth";
import { REACTION_KINDS, type ReactionKind } from "@/lib/types";

const KIND_LABEL: Record<ReactionKind, string> = {
  happy: "Happy",
  sad: "Sad",
  neutral: "Neutral",
  surprised: "Surprised",
  angry: "Angry"
};

interface ReactionBarProps {
  chapterId: string;
  initialCounts: Record<ReactionKind, number>;
}

export function ReactionBar({ chapterId, initialCounts }: ReactionBarProps) {
  const { user, ready } = useAuth();
  const [counts, setCounts] = useState<Record<ReactionKind, number>>(initialCounts);
  const [mine, setMine] = useState<ReactionKind | null>(null);
  const [pending, setPending] = useState<ReactionKind | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fetchedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    const key = `${chapterId}:${user?.uid ?? "guest"}`;
    if (fetchedFor.current === key) return;
    fetchedFor.current = key;
    let cancelled = false;
    void apiGet<{ data: { counts: Record<ReactionKind, number>; mine: ReactionKind | null } }>(
      `/api/reactions?context=chapter&target_id=${encodeURIComponent(chapterId)}`
    )
      .then((payload) => {
        if (cancelled) return;
        setCounts(payload.data.counts);
        setMine(payload.data.mine);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [ready, user, chapterId]);

  const toggle = async (kind: ReactionKind) => {
    if (!user) {
      setNote("Sign in to react to this chapter.");
      return;
    }
    if (pending) return;
    setPending(kind);
    setNote(null);
    const previousCounts = counts;
    const previousMine = mine;
    const optimistic: Record<ReactionKind, number> = { ...counts };
    if (mine === kind) {
      optimistic[kind] = Math.max(0, optimistic[kind] - 1);
      setMine(null);
    } else {
      if (mine) optimistic[mine] = Math.max(0, optimistic[mine] - 1);
      optimistic[kind] = optimistic[kind] + 1;
      setMine(kind);
    }
    setCounts(optimistic);
    try {
      const payload = await apiPost<{ data: { kind: ReactionKind | null; counts: Record<ReactionKind, number> } }>(
        "/api/reactions",
        { context: "chapter", target_id: chapterId, kind }
      );
      setCounts(payload.data.counts);
      setMine(payload.data.kind);
    } catch (caught) {
      setCounts(previousCounts);
      setMine(previousMine);
      const failure = caught as ApiError;
      setNote(
        failure.retryAfter
          ? `${failure.message} Try again in ${failure.retryAfter}s.`
          : failure.message
      );
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="reaction-bar" role="group" aria-label="React to this chapter">
      {REACTION_KINDS.map((kind) => (
        <button
          key={kind}
          className="reaction-btn"
          type="button"
          data-active={mine === kind}
          aria-pressed={mine === kind}
          aria-label={`${KIND_LABEL[kind]} reaction, count ${counts[kind] ?? 0}`}
          disabled={pending !== null}
          onClick={() => void toggle(kind)}
        >
          <img className="reaction-face" src={`/reactions/${kind}.svg`} alt="" width={34} height={34} />
          <span className="reaction-count">{counts[kind] ?? 0}</span>
        </button>
      ))}
      {note ? (
        <p className="reaction-note" role="status">
          {note}
        </p>
      ) : null}
    </div>
  );
}
