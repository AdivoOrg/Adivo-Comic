"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { apiGet, ApiError } from "@/lib/apiClient";
import { useAuth } from "@/lib/useAuth";
import { useAccount } from "@/lib/useAccount";
import { ErrorState, StateView } from "@/components/StateViews";
import { DiscussionCard } from "@/components/community/DiscussionCard";
import { ReplyThread } from "@/components/community/ReplyThread";
import { ReportDialog } from "@/components/community/ReportDialog";
import type { ContentAuthor, Discussion, Reply } from "@/lib/types";

interface ThreadResult {
  key: string;
  error: string | null;
  notFound: boolean;
  discussion: Discussion | null;
}

interface ReportTarget {
  targetType: "discussion" | "reply";
  targetId: string;
  parentId?: string;
  label: string;
}

interface ThreadViewProps {
  threadId: string;
}

export function ThreadView({ threadId }: ThreadViewProps) {
  const { user, ready } = useAuth();
  const { profile } = useAccount();
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${threadId}:${attempt}`;
  const [result, setResult] = useState<ThreadResult>({
    key: "",
    error: null,
    notFound: false,
    discussion: null
  });
  const [replyCount, setReplyCount] = useState(0);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void (async () => {
      try {
        const payload = await apiGet<{ data: Discussion }>(
          `/api/discussions/${encodeURIComponent(threadId)}`
        );
        if (cancelled) return;
        setResult({ key: requestKey, error: null, notFound: false, discussion: payload.data });
        setReplyCount(payload.data.reply_count);
      } catch (caught) {
        if (cancelled) return;
        const failure = caught as ApiError;
        const missing = failure.status === 404 || failure.code === "invalid_id";
        setResult({
          key: requestKey,
          error: missing ? null : failure.message,
          notFound: missing,
          discussion: null
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [threadId, requestKey, ready]);

  const loading = !ready || result.key !== requestKey;
  const discussion = result.discussion;
  const author: ContentAuthor | null = profile
    ? {
        username: profile.username,
        display_name: profile.display_name,
        avatar_url: profile.avatar_url
      }
    : null;

  if (loading) {
    return (
      <div className="container">
        <div className="thread-head">
          <span className="skeleton skeleton-line" style={{ width: 120 }} />
        </div>
        <div className="community-item" aria-busy="true">
          <span className="skeleton skeleton-line" style={{ width: "45%" }} />
          <span className="skeleton skeleton-line" />
          <span className="skeleton skeleton-line" style={{ width: "80%" }} />
        </div>
      </div>
    );
  }

  if (result.notFound) {
    return (
      <div className="container">
        <StateView
          title="Thread unavailable"
          message="This discussion was removed by its author or by a moderator, or the link is out of date."
          action={
            <Link className="btn btn-primary btn-sm" href="/community">
              Back to Community
            </Link>
          }
        />
      </div>
    );
  }

  if (result.error || !discussion) {
    return (
      <div className="container">
        <ErrorState
          message={result.error ?? "The thread could not be loaded."}
          onRetry={() => setAttempt((current) => current + 1)}
        />
      </div>
    );
  }

  const closed = discussion.status !== "published";

  return (
    <div className="container">
      <div className="thread-head">
        <Link className="btn btn-ghost btn-sm" href={discussion.context === "comic" && discussion.comic_id ? `/comic/${discussion.comic_id}` : discussion.context === "chapter" && discussion.comic_id && discussion.chapter_id ? `/read/${discussion.comic_id}/${discussion.chapter_id}` : "/community"}>
          <ArrowLeft size={15} />
          {discussion.context === "community" ? "Community" : "Back"}
        </Link>
      </div>

      {notice ? (
        <p className="form-note" role="status">
          {notice}
        </p>
      ) : null}

      <DiscussionCard
        discussion={discussion}
        variant="thread"
        canReport={ready && Boolean(user)}
        onUpdated={(updated) => setResult((current) => ({ ...current, discussion: updated }))}
        onDeleted={() => setResult((current) => ({ ...current, notFound: true, discussion: null }))}
        onReport={(target) =>
          setReport({
            targetType: "discussion",
            targetId: target.id,
            label: target.title || `${target.type} by ${target.author.username}`
          })
        }
      />

      <ReplyThread
        discussionId={discussion.id}
        replyCount={replyCount}
        signedIn={ready && Boolean(user)}
        author={author}
        closed={closed}
        onCountChange={setReplyCount}
        onReportReply={(reply: Reply) =>
          setReport({
            targetType: "reply",
            targetId: reply.id,
            parentId: discussion.id,
            label: `reply by ${reply.author.username}`
          })
        }
      />

      {report ? (
        <ReportDialog
          targetType={report.targetType}
          targetId={report.targetId}
          parentId={report.parentId}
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
    </div>
  );
}
