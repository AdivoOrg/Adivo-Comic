"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiGet, ApiError } from "@/lib/apiClient";
import { ErrorState, StateView } from "@/components/StateViews";
import { DiscussionComposer } from "@/components/community/DiscussionComposer";
import { DiscussionCard } from "@/components/community/DiscussionCard";
import { ReplyThread } from "@/components/community/ReplyThread";
import { ReportDialog } from "@/components/community/ReportDialog";
import { useAuth } from "@/lib/useAuth";
import type {
  Discussion,
  DiscussionContext,
  DiscussionPage,
  DiscussionType,
  Reply,
  ReportTarget
} from "@/lib/types";

interface ReportState {
  targetType: ReportTarget;
  targetId: string;
  parentId?: string;
  label: string;
}

const PAGE_SIZE = 10;

interface DiscussionFeedProps {
  context: Exclude<DiscussionContext, "community">;
  comicId: string;
  chapterId?: string;
  heading: string;
  composerKind: DiscussionType;
  composerTitle: string;
  emptyTitle: string;
  emptyMessage: string;
}

export function DiscussionFeed({
  context,
  comicId,
  chapterId,
  heading,
  composerKind,
  composerTitle,
  emptyTitle,
  emptyMessage
}: DiscussionFeedProps) {
  const { user, ready } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${context}:${comicId}:${chapterId ?? "-"}:${attempt}:${ready}`;
  const [feed, setFeed] = useState<{ key: string; error: string | null; items: Discussion[]; cursor: string | null }>({
    key: "",
    error: null,
    items: [],
    cursor: null
  });
  const items = feed.key === requestKey ? feed.items : [];
  const cursor = feed.key === requestKey ? feed.cursor : null;
  const loading = ready && feed.key !== requestKey;
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openReplies, setOpenReplies] = useState<Record<string, boolean>>({});
  const [report, setReport] = useState<ReportState | null>(null);

  const path = useMemo(() => {
    const params = new URLSearchParams({ context, limit: String(PAGE_SIZE) });
    params.set("comic_id", comicId);
    if (chapterId) params.set("chapter_id", chapterId);
    return `/api/discussions?${params.toString()}`;
  }, [context, comicId, chapterId]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void apiGet<DiscussionPage>(path)
      .then((payload) => {
        if (cancelled) return;
        setFeed({ key: requestKey, error: null, items: payload.data, cursor: payload.next_cursor ?? null });
      })
      .catch((caught: Error) => {
        if (cancelled) return;
        setFeed({ key: requestKey, error: caught.message, items: [], cursor: null });
      });
    return () => {
      cancelled = true;
    };
  }, [path, ready, requestKey]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const payload = await apiGet<DiscussionPage>(`${path}&cursor=${encodeURIComponent(cursor)}`);
      setFeed((current) => {
        const known = new Set(current.items.map((entry) => entry.id));
        return {
          ...current,
          items: [...current.items, ...payload.data.filter((entry) => !known.has(entry.id))],
          cursor: payload.next_cursor ?? null
        };
      });
    } catch (caught) {
      setMoreError((caught as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, loadingMore, path]);

  const applyUpdate = useCallback((updated: Discussion) => {
    setFeed((current) => ({
      ...current,
      items: current.items.map((entry) => (entry.id === updated.id ? updated : entry))
    }));
  }, []);

  const applyDelete = useCallback((id: string) => {
    setFeed((current) => ({
      ...current,
      items: current.items.map((entry) =>
        entry.id === id ? { ...entry, status: "deleted" as const, body: "", title: "" } : entry
      )
    }));
  }, []);

  const prepend = useCallback((discussion: Discussion) => {
    setFeed((current) => ({
      ...current,
      items: [discussion, ...current.items.filter((entry) => entry.id !== discussion.id)]
    }));
    setNotice(null);
  }, []);

  const reported = useCallback((applied: boolean) => {
    setReport(null);
    setNotice(applied ? "Report submitted. Moderators will review it." : "Report recorded.");
  }, []);

  const signedIn = user !== null;

  return (
    <section className="section discussion-section" aria-label={heading}>
      <div className="section-head">
        <h2 className="section-title">{heading}</h2>
        {items.length > 0 ? (
          <span className="section-count">{items.length}</span>
        ) : null}
      </div>

      {signedIn ? (
        <DiscussionComposer
          kinds={[composerKind]}
          context={context}
          comicId={comicId}
          chapterId={chapterId}
          onCreated={prepend}
        />
      ) : ready ? (
        <StateView
          title={composerTitle}
          message="Sign in with your Adivo account to join this conversation."
          action={
            <Link className="btn btn-primary btn-sm" href="/auth">
              Sign in
            </Link>
          }
        />
      ) : null}

      {notice ? (
        <p className="form-note" role="status">
          {notice}
        </p>
      ) : null}

      {loading ? (
        <div className="community-feed" aria-busy="true">
          {[0, 1].map((item) => (
            <div className="community-item" key={item}>
              <span className="skeleton skeleton-line" style={{ width: "40%" }} />
              <span className="skeleton skeleton-line" />
              <span className="skeleton skeleton-line" style={{ width: "85%" }} />
            </div>
          ))}
        </div>
      ) : feed.error ? (
        <ErrorState message={feed.error} onRetry={() => setAttempt((current) => current + 1)} />
      ) : items.length === 0 ? (
        <StateView title={emptyTitle} message={emptyMessage} />
      ) : (
        <div className="community-feed">
          {items.map((discussion) => (
            <div className="discussion-stack" key={discussion.id}>
              <DiscussionCard
                discussion={discussion}
                canReport={signedIn}
                repliesOpen={Boolean(openReplies[discussion.id])}
                onToggleReplies={() =>
                  setOpenReplies((current) => ({ ...current, [discussion.id]: !current[discussion.id] }))
                }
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
              {openReplies[discussion.id] ? (
                <ReplyThread
                  discussionId={discussion.id}
                  replyCount={discussion.reply_count}
                  signedIn={signedIn}
                  author={discussion.author}
                  closed={discussion.status !== "published"}
                  onCountChange={(count) =>
                    setFeed((current) => ({
                      ...current,
                      items: current.items.map((entry) =>
                        entry.id === discussion.id ? { ...entry, reply_count: count } : entry
                      )
                    }))
                  }
                  onReportReply={(reply: Reply) =>
                    setReport({
                      targetType: "reply",
                      targetId: reply.id,
                      parentId: discussion.id,
                      label: `Reply by ${reply.author.username}`
                    })
                  }
                />
              ) : null}
            </div>
          ))}
        </div>
      )}

      {moreError ? <ErrorState message={moreError} onRetry={() => void loadMore()} /> : null}
      {!loading && cursor ? (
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
          parentId={report.parentId}
          contextLabel={report.label}
          onClose={() => setReport(null)}
          onReported={(result) => reported(result.applied)}
        />
      ) : null}
    </section>
  );
}
