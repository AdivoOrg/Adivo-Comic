"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Flag, MessageSquare, Pencil, Star, Trash2, Wand2 } from "lucide-react";
import { apiDelete, apiPatch, ApiError } from "@/lib/apiClient";
import { formatTimestamp, relativeTime } from "@/lib/format";
import { SpoilerText } from "@/components/community/SpoilerText";
import type { Discussion } from "@/lib/types";

const BODY_MAX = 2000;
const NOTE_MAX = 600;
const TITLE_MAX = 120;

const TYPE_LABEL: Record<Discussion["type"], string> = {
  post: "Discussion",
  review: "Review",
  recommendation: "Recommendation"
};

const STATUS_LABEL: Record<Discussion["status"], string> = {
  published: "",
  removed: "Hidden by a moderator",
  deleted: "Deleted by you"
};

interface DiscussionCardProps {
  discussion: Discussion;
  variant?: "feed" | "thread";
  canReport?: boolean;
  repliesOpen?: boolean;
  onToggleReplies?: () => void;
  onUpdated?: (discussion: Discussion) => void;
  onDeleted?: (id: string) => void;
  onReport?: (discussion: Discussion) => void;
}

export function DiscussionCard({
  discussion,
  variant = "feed",
  canReport = false,
  repliesOpen = false,
  onToggleReplies,
  onUpdated,
  onDeleted,
  onReport
}: DiscussionCardProps) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [title, setTitle] = useState(discussion.title);
  const [body, setBody] = useState(discussion.body);
  const [spoiler, setSpoiler] = useState(discussion.spoiler);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const thread = variant === "thread";
  const hidden = discussion.status !== "published";
  const bodyMax = discussion.type === "recommendation" ? NOTE_MAX : BODY_MAX;
  const initial = (discussion.author.display_name || discussion.author.username || "?").charAt(0).toUpperCase();
  const profileHref = `/profile/${discussion.author.username}`;

  const startEdit = () => {
    setTitle(discussion.title);
    setBody(discussion.body);
    setSpoiler(discussion.spoiler);
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    if (body.trim().length < 3) {
      setError("Write at least 3 characters.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const payload = await apiPatch<{ data: Discussion }>(`/api/discussions/${discussion.id}`, {
        title: discussion.type === "recommendation" ? undefined : title.trim(),
        body: body.trim(),
        spoiler
      });
      setEditing(false);
      onUpdated?.(payload.data);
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
      await apiDelete(`/api/discussions/${discussion.id}`);
      setConfirming(false);
      onDeleted?.(discussion.id);
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setPending(false);
    }
  };

  return (
    <article className={thread ? "community-item thread-item" : "community-item"}>
      <header className="community-head">
        <span className="community-avatar" aria-hidden="true">
          {discussion.author.avatar_url ? (
            <Image src={discussion.author.avatar_url} alt="" fill sizes="36px" />
          ) : (
            initial
          )}
        </span>
        <span className="community-byline">
          <Link className="community-name" href={profileHref}>
            {discussion.author.display_name || discussion.author.username}
          </Link>
          <span className="community-handle">
            @{discussion.author.username}
            <span className="community-separator">·</span>
            <time
              dateTime={discussion.created_at ? new Date(discussion.created_at).toISOString() : undefined}
              title={formatTimestamp(discussion.created_at)}
            >
              {relativeTime(discussion.created_at)}
            </time>
            {discussion.edited ? (
              <>
                <span className="community-separator">·</span>
                <span title={formatTimestamp(discussion.edited_at)}>edited</span>
              </>
            ) : null}
          </span>
        </span>
        <span className="community-tags">
          <span className={`type-pill type-${discussion.type}`}>
            {discussion.type === "review" ? <Star size={12} /> : null}
            {discussion.type === "recommendation" ? <Wand2 size={12} /> : null}
            {TYPE_LABEL[discussion.type]}
          </span>
          {hidden ? <span className="status-pill">{STATUS_LABEL[discussion.status]}</span> : null}
          {discussion.spoiler ? <span className="status-pill">spoiler</span> : null}
        </span>
      </header>

      {editing ? (
        <div className="composer">
          {discussion.type === "recommendation" ? null : (
            <div>
              <label className="label" htmlFor={`edit-title-${discussion.id}`}>
                Title
              </label>
              <input
                id={`edit-title-${discussion.id}`}
                className="input"
                value={title}
                maxLength={TITLE_MAX}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
          )}
          <div>
            <label className="label" htmlFor={`edit-body-${discussion.id}`}>
              Body
            </label>
            <textarea
              id={`edit-body-${discussion.id}`}
              className="input input-area"
              rows={4}
              value={body}
              maxLength={bodyMax}
              onChange={(event) => setBody(event.target.value)}
            />
            <span className="field-hint">
              {body.length}/{bodyMax}
            </span>
          </div>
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
              {pending ? "Saving…" : "Save changes"}
            </button>
            <button className="btn btn-ghost btn-sm" type="button" disabled={pending} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          {discussion.title ? (
            thread ? (
              <h1 className="thread-title">{discussion.title}</h1>
            ) : (
              <h2 className="community-title">
                <Link href={`/community/${discussion.id}`}>{discussion.title}</Link>
              </h2>
            )
          ) : null}
          {hidden && discussion.status === "deleted" ? (
            <p className="community-body community-muted">This content is no longer visible to other readers.</p>
          ) : (
            <SpoilerText text={discussion.body} spoiler={discussion.spoiler} clamped={!thread} />
          )}
        </>
      )}

      {discussion.comic ? (
        <Link className="rec-card" href={`/comic/${discussion.comic.id}`}>
          <span className="rec-poster">
            <Image src={discussion.comic.poster} alt="" fill sizes="56px" />
          </span>
          <span className="rec-main">
            <span className="rec-title">{discussion.comic.title}</span>
            <span className="rec-meta">
              {discussion.comic.kind ? <span>{discussion.comic.kind}</span> : null}
              {discussion.comic.status ? <span>{discussion.comic.status}</span> : null}
              {discussion.comic.latest_chapter != null ? (
                <span>Ch. {discussion.comic.latest_chapter}</span>
              ) : null}
            </span>
          </span>
          <span className="rec-cta">Open</span>
        </Link>
      ) : null}

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      <footer className="community-foot">
        {onToggleReplies ? (
          <button
            className="community-stat"
            type="button"
            aria-expanded={repliesOpen}
            onClick={onToggleReplies}
          >
            <MessageSquare size={15} />
            {discussion.reply_count} {discussion.reply_count === 1 ? "reply" : "replies"}
          </button>
        ) : (
          <Link className="community-stat" href={`/community/${discussion.id}`}>
            <MessageSquare size={15} />
            {discussion.reply_count} {discussion.reply_count === 1 ? "reply" : "replies"}
          </Link>
        )}
        {!thread && !onToggleReplies ? (
          <Link className="btn btn-ghost btn-sm" href={`/community/${discussion.id}`}>
            Open
          </Link>
        ) : null}
        <span className="community-actions">
          {discussion.mine && !hidden ? (
            <>
              <button className="btn btn-ghost btn-sm" type="button" disabled={pending} onClick={startEdit}>
                <Pencil size={14} />
                Edit
              </button>
              {confirming ? (
                <>
                  <button className="btn btn-danger btn-sm" type="button" disabled={pending} onClick={() => void remove()}>
                    <Trash2 size={14} />
                    Confirm delete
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
          {!discussion.mine && !hidden && canReport && onReport ? (
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => onReport(discussion)}>
              <Flag size={14} />
              Report
            </button>
          ) : null}
        </span>
      </footer>
    </article>
  );
}
