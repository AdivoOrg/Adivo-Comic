"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { CornerDownRight, Flag, MessageSquare, Pencil, Send, Trash2 } from "lucide-react";
import { apiDelete, apiGet, apiPatch, apiPost, ApiError } from "@/lib/apiClient";
import { formatTimestamp, relativeTime } from "@/lib/format";
import { SpoilerText } from "@/components/community/SpoilerText";
import { ErrorState, StateView } from "@/components/StateViews";
import type { ContentAuthor, Reply, ReplyPage } from "@/lib/types";

const REPLY_MAX = 1200;
const PAGE_SIZE = 20;

const STATUS_LABEL: Record<Reply["status"], string> = {
  published: "",
  removed: "Hidden by a moderator",
  deleted: "Deleted by you"
};

interface ReplyThreadProps {
  discussionId: string;
  replyCount: number;
  signedIn: boolean;
  author: ContentAuthor | null;
  closed?: boolean;
  onCountChange: (count: number) => void;
  onReportReply?: (reply: Reply) => void;
}

interface ReplyItemProps {
  reply: Reply;
  discussionId: string;
  onReplyTo: (reply: Reply) => void;
  onReport?: (reply: Reply) => void;
  onChanged: (reply: Reply) => void;
  onDeleted: (id: string, count: number | null) => void;
}

function ReplyItem({
  reply,
  discussionId,
  onReplyTo,
  onReport,
  onChanged,
  onDeleted
}: ReplyItemProps) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(reply.body);
  const [spoiler, setSpoiler] = useState(reply.spoiler);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initial = (reply.author.display_name || reply.author.username || "?").charAt(0).toUpperCase();
  const hidden = reply.status !== "published";

  const save = async () => {
    if (body.trim().length < 1) {
      setError("Write a reply first.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const payload = await apiPatch<{ data: Reply }>(
        `/api/discussions/${encodeURIComponent(discussionId)}/replies/${reply.id}`,
        { body: body.trim(), spoiler }
      );
      setEditing(false);
      onChanged(payload.data);
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setPending(false);
    }
  };

  const remove = async () => {
    setPending(true);
    setError(null);
    try {
      const payload = await apiDelete<{ data: { deleted: boolean; reply_count?: number } }>(
        `/api/discussions/${encodeURIComponent(discussionId)}/replies/${reply.id}`
      );
      setConfirming(false);
      onDeleted(reply.id, payload.data.reply_count ?? null);
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setPending(false);
    }
  };

  return (
    <li className="reply-item">
      <span className="community-avatar community-avatar-sm" aria-hidden="true">
        {reply.author.avatar_url ? (
          <Image src={reply.author.avatar_url} alt="" fill sizes="28px" />
        ) : (
          initial
        )}
      </span>
      <div className="reply-main">
        <span className="community-byline">
          <Link className="community-name" href={`/profile/${reply.author.username}`}>
            {reply.author.display_name || reply.author.username}
          </Link>
          <span className="community-handle">
            @{reply.author.username}
            <span className="community-separator">·</span>
            <time
              dateTime={reply.created_at ? new Date(reply.created_at).toISOString() : undefined}
              title={formatTimestamp(reply.created_at)}
            >
              {relativeTime(reply.created_at)}
            </time>
            {reply.edited ? (
              <>
                <span className="community-separator">·</span>
                <span title={formatTimestamp(reply.edited_at)}>edited</span>
              </>
            ) : null}
          </span>
        </span>
        {reply.reply_to ? (
          <span className="reply-target">
            <CornerDownRight size={13} />
            to {reply.reply_to.display_name}
          </span>
        ) : null}
        {hidden ? (
          <span className="status-pill">{STATUS_LABEL[reply.status]}</span>
        ) : null}
        {editing ? (
          <div className="reply-edit">
            <label className="sr-only" htmlFor={`reply-edit-${reply.id}`}>
              Edit reply
            </label>
            <textarea
              id={`reply-edit-${reply.id}`}
              className="input input-area"
              rows={3}
              value={body}
              maxLength={REPLY_MAX}
              onChange={(event) => setBody(event.target.value)}
            />
            <div className="setting-row">
              <div className="setting-text">
                <strong>Contains spoilers</strong>
                <span>Readers must tap to reveal the text.</span>
              </div>
              <button
                className="toggle"
                type="button"
                role="switch"
                aria-checked={spoiler}
                data-on={spoiler}
                onClick={() => setSpoiler((current) => !current)}
              >
                <span className="toggle-knob" />
                <span className="sr-only">Contains spoilers</span>
              </button>
            </div>
            <div className="composer-actions">
              <button className="btn btn-primary btn-sm" type="button" disabled={pending} onClick={() => void save()}>
                Save
              </button>
              <button className="btn btn-ghost btn-sm" type="button" disabled={pending} onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : hidden && reply.status === "deleted" ? (
          <p className="community-body community-muted">This reply is no longer visible to other readers.</p>
        ) : (
          <SpoilerText text={reply.body} spoiler={reply.spoiler} />
        )}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <span className="reply-actions">
          {!hidden && !reply.mine ? (
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => onReplyTo(reply)}>
              <MessageSquare size={14} />
              Reply
            </button>
          ) : null}
          {reply.mine && !hidden ? (
            <>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                disabled={pending}
                onClick={() => {
                  setBody(reply.body);
                  setSpoiler(reply.spoiler);
                  setError(null);
                  setEditing(true);
                }}
              >
                <Pencil size={14} />
                Edit
              </button>
              {confirming ? (
                <>
                  <button className="btn btn-danger btn-sm" type="button" disabled={pending} onClick={() => void remove()}>
                    <Trash2 size={14} />
                    Confirm
                  </button>
                  <button className="btn btn-ghost btn-sm" type="button" disabled={pending} onClick={() => setConfirming(false)}>
                    Keep
                  </button>
                </>
              ) : (
                <button className="btn btn-ghost btn-sm" type="button" disabled={pending} onClick={() => setConfirming(true)}>
                  <Trash2 size={14} />
                  Delete
                </button>
              )}
            </>
          ) : null}
          {!reply.mine && !hidden && onReport ? (
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => onReport(reply)}>
              <Flag size={14} />
              Report
            </button>
          ) : null}
        </span>
      </div>
    </li>
  );
}

export function ReplyThread({
  discussionId,
  replyCount,
  signedIn,
  author,
  closed,
  onCountChange,
  onReportReply
}: ReplyThreadProps) {
  const [replies, setReplies] = useState<Reply[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [target, setTarget] = useState<Reply | null>(null);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [visible, setVisible] = useState(replyCount);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const loadedFor = useRef<string | null>(null);

  const load = useCallback(
    async (mode: "first" | "more") => {
      if (mode === "first") setLoading(true);
      else setLoadingMore(true);
      setError(null);
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (mode === "more" && cursor) params.set("cursor", cursor);
      try {
        const payload = await apiGet<ReplyPage>(
          `/api/discussions/${encodeURIComponent(discussionId)}/replies?${params.toString()}`
        );
        setReplies((current) => (mode === "more" ? [...current, ...payload.data] : payload.data));
        setCursor(payload.next_cursor ?? null);
        setVisible(payload.reply_count);
        onCountChange(payload.reply_count);
        loadedFor.current = discussionId;
      } catch (cause) {
        setError((cause as ApiError).message);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [cursor, discussionId, onCountChange]
  );

  useEffect(() => {
    if (loadedFor.current === discussionId) return;
    void load("first");
  }, [discussionId, load]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = body.trim();
    if (text.length < 1 || pending) return;
    setPending(true);
    setFormError(null);
    const optimistic: Reply = {
      id: `pending-${Date.now()}`,
      body: text,
      spoiler,
      status: "published",
      author: author ?? { username: "", display_name: "You", avatar_url: "" },
      reply_to: target ? { id: target.id, display_name: target.author.display_name } : null,
      created_at: Date.now(),
      updated_at: Date.now(),
      edited: false,
      edited_at: null,
      mine: true
    };
    setReplies((current) => [...current, optimistic]);
    setBody("");
    setSpoiler(false);
    setTarget(null);
    try {
      const payload = await apiPost<{ data: Reply }>(
        `/api/discussions/${encodeURIComponent(discussionId)}/replies`,
        { body: text, spoiler, reply_to: target?.id }
      );
      const created = payload.data;
      setReplies((current) => current.map((item) => (item.id === optimistic.id ? created : item)));
      const nextCount = created.reply_count ?? visible + 1;
      setVisible(nextCount);
      onCountChange(nextCount);
    } catch (cause) {
      const failure = cause as ApiError;
      setReplies((current) => current.filter((item) => item.id !== optimistic.id));
      setBody(text);
      setFormError(
        failure.retryAfter ? `${failure.message} Try again in ${failure.retryAfter}s.` : failure.message
      );
    } finally {
      setPending(false);
    }
  };

  const applyChange = (updated: Reply) => {
    setReplies((current) => current.map((item) => (item.id === updated.id ? updated : item)));
  };

  const applyDelete = (id: string, count: number | null) => {
    setReplies((current) =>
      current.map((item) => (item.id === id ? { ...item, status: "deleted", body: "" } : item))
    );
    if (count !== null) {
      setVisible(count);
      onCountChange(count);
    }
  };

  return (
    <section className="reply-section">
      <div className="section-head">
        <h2 className="section-title">
          {visible} {visible === 1 ? "reply" : "replies"}
        </h2>
      </div>

      {signedIn && !closed ? (
        <form className="reply-composer" onSubmit={submit}>
          {target ? (
            <span className="reply-target">
              <CornerDownRight size={13} />
              replying to {target.author.display_name || target.author.username}
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => setTarget(null)}>
                Clear
              </button>
            </span>
          ) : null}
          <label className="sr-only" htmlFor="reply-body">
            Write a reply
          </label>
          <textarea
            id="reply-body"
            className="input input-area"
            rows={3}
            ref={composerRef}
            value={body}
            maxLength={REPLY_MAX}
            placeholder="Reply in plain text. Keep plot turns behind the spoiler flag."
            onChange={(event) => setBody(event.target.value)}
          />
          <div className="reply-composer-foot">
            <span className="field-hint">
              {body.length}/{REPLY_MAX}
            </span>
            <div className="setting-row reply-spoiler">
              <div className="setting-text">
                <strong>Spoiler</strong>
              </div>
              <button
                className="toggle"
                type="button"
                role="switch"
                aria-checked={spoiler}
                data-on={spoiler}
                onClick={() => setSpoiler((current) => !current)}
              >
                <span className="toggle-knob" />
                <span className="sr-only">Mark this reply as a spoiler</span>
              </button>
            </div>
            <button className="btn btn-primary btn-sm" type="submit" disabled={pending || body.trim().length < 1}>
              <Send size={15} />
              {pending ? "Sending…" : "Reply"}
            </button>
          </div>
          {formError ? (
            <p className="form-error" role="alert">
              {formError}
            </p>
          ) : null}
        </form>
      ) : closed ? (
        <StateView title="Replies are closed" message="This thread is no longer visible to other readers." />
      ) : (
        <StateView
          title="Sign in to reply"
          message="Replies are limited to signed-in readers and are rate limited."
          action={
            <Link className="btn btn-primary btn-sm" href="/auth">
              Sign in
            </Link>
          }
        />
      )}

      {loading ? (
        <p className="community-loading" role="status">
          Loading replies…
        </p>
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load("first")} />
      ) : replies.length === 0 ? (
        <StateView title="No replies yet" message="Be the first to respond to this thread." />
      ) : (
        <>
          <ul className="reply-list">
            {replies.map((reply) => (
              <ReplyItem
                key={reply.id}
                reply={reply}
                discussionId={discussionId}
                onReplyTo={(chosen) => {
                  setTarget(chosen);
                  composerRef.current?.focus();
                }}
                onReport={onReportReply}
                onChanged={applyChange}
                onDeleted={applyDelete}
              />
            ))}
          </ul>
          {cursor ? (
            <div className="pagination-row">
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                disabled={loadingMore}
                onClick={() => void load("more")}
              >
                {loadingMore ? "Loading…" : "Load more replies"}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
