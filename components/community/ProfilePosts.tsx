"use client";

import { useEffect, useState } from "react";
import { apiGet, ApiError } from "@/lib/apiClient";
import { useAuth } from "@/lib/useAuth";
import { ErrorState, StateView } from "@/components/StateViews";
import { DiscussionCard } from "@/components/community/DiscussionCard";
import { ReportDialog } from "@/components/community/ReportDialog";
import type { Discussion, ProfilePostsPage } from "@/lib/types";

const PAGE_SIZE = 10;

interface ProfilePostsProps {
  username: string;
}

interface PostsState {
  key: string;
  error: string | null;
  items: Discussion[];
  cursor: string | null;
}

export function ProfilePosts({ username }: ProfilePostsProps) {
  const { user, ready } = useAuth();
  const signedIn = ready && Boolean(user);
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${username}:${attempt}`;
  const [posts, setPosts] = useState<PostsState>({ key: "", error: null, items: [], cursor: null });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [report, setReport] = useState<{ id: string; label: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void apiGet<ProfilePostsPage>(
      `/api/profiles/${encodeURIComponent(username)}/posts?limit=${PAGE_SIZE}`
    )
      .then((payload) => {
        if (cancelled) return;
        setPosts({ key: requestKey, error: null, items: payload.data, cursor: payload.next_cursor });
      })
      .catch((cause: Error) => {
        if (cancelled) return;
        setPosts({ key: requestKey, error: cause.message, items: [], cursor: null });
      });
    return () => {
      cancelled = true;
    };
  }, [username, requestKey, ready]);

  const loadMore = async () => {
    if (!posts.cursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const payload = await apiGet<ProfilePostsPage>(
        `/api/profiles/${encodeURIComponent(username)}/posts?limit=${PAGE_SIZE}&cursor=${encodeURIComponent(posts.cursor)}`
      );
      setPosts((current) => ({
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

  if (!ready || posts.key !== requestKey) {
    return (
      <div className="community-feed" aria-busy="true">
        <div className="community-item">
          <span className="skeleton skeleton-line" style={{ width: "40%" }} />
          <span className="skeleton skeleton-line" />
        </div>
      </div>
    );
  }

  if (posts.error) {
    return <ErrorState message={posts.error} onRetry={() => setAttempt((current) => current + 1)} />;
  }

  if (posts.items.length === 0) {
    return <StateView title="No public posts yet" message="This reader has not shared anything publicly." />;
  }

  return (
    <>
      {notice ? (
        <p className="form-note" role="status">
          {notice}
        </p>
      ) : null}
      <div className="community-feed">
        {posts.items.map((discussion) => (
          <DiscussionCard
            key={discussion.id}
            discussion={discussion}
            canReport={signedIn}
            onUpdated={(updated) =>
              setPosts((current) => ({
                ...current,
                items: current.items.map((item) => (item.id === updated.id ? updated : item))
              }))
            }
            onDeleted={(id) =>
              setPosts((current) => ({
                ...current,
                items: current.items.filter((item) => item.id !== id)
              }))
            }
            onReport={(target) =>
              setReport({ id: target.id, label: target.title || `post by ${target.author.username}` })
            }
          />
        ))}
      </div>
      {moreError ? <ErrorState message={moreError} onRetry={() => void loadMore()} /> : null}
      {posts.cursor ? (
        <div className="pagination-row">
          <button
            className="btn btn-secondary btn-sm"
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? "Loading…" : "Load more posts"}
          </button>
        </div>
      ) : null}
      {report ? (
        <ReportDialog
          targetType="discussion"
          targetId={report.id}
          contextLabel={report.label}
          onClose={() => setReport(null)}
          onReported={(payload) =>
            setNotice(
              payload.applied
                ? "Report sent. A moderator will review it."
                : "You already reported this. A moderator will review it."
            )
          }
        />
      ) : null}
    </>
  );
}
