"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiGet, ApiError } from "@/lib/apiClient";
import { loadCache, peekCache } from "@/lib/clientCache";
import { useAuth } from "@/lib/useAuth";
import { ErrorState, StateView } from "@/components/StateViews";
import { DiscussionCard } from "@/components/community/DiscussionCard";
import { DiscussionComposer } from "@/components/community/DiscussionComposer";
import { ReportDialog } from "@/components/community/ReportDialog";
import type { Discussion, DiscussionPage, DiscussionType } from "@/lib/types";

const FEED_TTL = 30_000;
const PAGE_SIZE = 20;

const FILTERS: { value: DiscussionType | "all"; label: string }[] = [
  { value: "all", label: "Everything" },
  { value: "post", label: "Discussions" },
  { value: "review", label: "Reviews" },
  { value: "recommendation", label: "Recommendations" }
];

interface FeedState {
  key: string;
  error: string | null;
  items: Discussion[];
  cursor: string | null;
}

interface ReportTarget {
  targetType: "discussion" | "reply";
  targetId: string;
  label: string;
}

function emptyFeed(): FeedState {
  return { key: "", error: null, items: [], cursor: null };
}

function feedPath(filter: DiscussionType | "all"): string {
  return filter === "all"
    ? `/api/discussions?limit=${PAGE_SIZE}`
    : `/api/discussions?limit=${PAGE_SIZE}&type=${filter}`;
}

function seed(path: string, identity?: string | null): FeedState {
  const cached = peekCache<DiscussionPage>(path, FEED_TTL, identity);
  if (!cached) return { key: "", error: null, items: [], cursor: null };
  return { key: path, error: null, items: cached.value.data, cursor: cached.value.next_cursor };
}

export function CommunityView() {
  const { user, ready } = useAuth();
  const signedIn = ready && Boolean(user);
  const uid = user?.uid ?? null;
  const identity = ready ? uid : null;
  const [filter, setFilter] = useState<DiscussionType | "all">("all");
  const [attempt, setAttempt] = useState(0);
  const path = feedPath(filter);
  const [feed, setFeed] = useState<FeedState>(() => (ready ? seed(path, uid) : emptyFeed()));
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void loadCache<DiscussionPage>(path, () => apiGet<DiscussionPage>(path), uid)
      .then((payload) => {
        if (cancelled) return;
        setFeed({ key: path, error: null, items: payload.data, cursor: payload.next_cursor });
      })
      .catch((cause: Error) => {
        if (cancelled) return;
        setFeed({ key: path, error: cause.message, items: [], cursor: null });
      });
    return () => {
      cancelled = true;
    };
  }, [path, attempt, ready, uid]);

  const loading = !ready || feed.key !== path;

  const loadMore = async () => {
    if (!feed.cursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const payload = await apiGet<DiscussionPage>(`${path}&cursor=${encodeURIComponent(feed.cursor)}`);
      setFeed((current) => ({
        ...current,
        items: [...current.items, ...payload.data],
        cursor: payload.next_cursor
      }));
    } catch (cause) {
      setMoreError((cause as ApiError).message);
    } finally {
      setLoadingMore(false);
    }
  };

  const prepend = (discussion: Discussion) => {
    setNotice(null);
    const matches = filter === "all" || discussion.type === filter;
    setFeed((current) =>
      matches
        ? {
            ...current,
            items: [discussion, ...current.items.filter((item) => item.id !== discussion.id)]
          }
        : current
    );
  };

  const applyUpdate = (discussion: Discussion) => {
    setFeed((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === discussion.id ? discussion : item))
    }));
  };

  const applyDelete = (id: string) => {
    setFeed((current) => ({ ...current, items: current.items.filter((item) => item.id !== id) }));
  };

  const reported = (applied: boolean) => {
    setNotice(
      applied
        ? "Report sent. A moderator will review it."
        : "You already reported this. A moderator will review it."
    );
  };

  return (
    <div className="container">
      <div className="page-head">
        <h1 className="page-title">Community</h1>
        <p className="page-subtitle">
          Discussions, reviews and recommendations from readers. Spoilers stay hidden until a
          reader chooses to reveal them, and every post can be reported for moderation.
        </p>
      </div>

      {ready && user ? (
        <DiscussionComposer
          kinds={["post", "review", "recommendation"]}
          context="community"
          onCreated={prepend}
        />
      ) : (
        <StateView
          title="Join the conversation"
          message="Sign in to start discussions, write reviews and recommend comics from the catalog."
          action={
            <Link className="btn btn-primary btn-sm" href="/auth">
              Sign in
            </Link>
          }
        />
      )}

      {notice ? (
        <p className="form-note" role="status">
          {notice}
        </p>
      ) : null}

      <div className="community-filters" role="group" aria-label="Filter community content">
        {FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            className="chip"
            data-active={filter === option.value}
            aria-pressed={filter === option.value}
            onClick={() => {
              setFilter(option.value);
              setNotice(null);
              setMoreError(null);
            }}
          >
            {option.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="community-feed" aria-busy="true">
          {[0, 1, 2].map((item) => (
            <div className="community-item" key={item}>
              <span className="skeleton skeleton-line" style={{ width: "40%" }} />
              <span className="skeleton skeleton-line" />
              <span className="skeleton skeleton-line" style={{ width: "85%" }} />
            </div>
          ))}
        </div>
      ) : feed.error ? (
        <ErrorState message={feed.error} onRetry={() => setAttempt((current) => current + 1)} />
      ) : feed.items.length === 0 ? (
        <StateView
          title={filter === "all" ? "No conversations yet" : "Nothing here yet"}
          message={
            filter === "all"
              ? "Start the first discussion, review or recommendation."
              : "Try another filter, or be the first to add this kind of content."
          }
        />
      ) : (
        <div className="community-feed">
          {feed.items.map((discussion) => (
            <DiscussionCard
              key={discussion.id}
              discussion={discussion}
              canReport={signedIn}
              onUpdated={applyUpdate}
              onDeleted={applyDelete}
              onReport={(target) =>
                setReport({
                  targetType: "discussion",
                  targetId: target.id,
                  label: target.title || `${target.type} by ${target.author.username}`
                })
              }
            />
          ))}
        </div>
      )}

      {moreError ? <ErrorState message={moreError} onRetry={() => void loadMore()} /> : null}
      {!loading && feed.cursor ? (
        <div className="pagination-row">
          <button className="btn btn-secondary btn-sm" type="button" disabled={loadingMore} onClick={() => void loadMore()}>
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        </div>
      ) : null}

      {report ? (
        <ReportDialog
          targetType={report.targetType}
          targetId={report.targetId}
          contextLabel={report.label}
          onClose={() => setReport(null)}
          onReported={(result) => reported(result.applied)}
        />
      ) : null}
    </div>
  );
}
