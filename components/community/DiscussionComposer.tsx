"use client";

import { useState } from "react";
import { MessageSquare, Send, Star } from "lucide-react";
import { apiPost, ApiError } from "@/lib/apiClient";
import { ComicPicker, type PickedComic } from "@/components/community/ComicPicker";
import type { Discussion, DiscussionContext, DiscussionInput, DiscussionType } from "@/lib/types";

const BODY_MAX = 2000;
const NOTE_MAX = 600;
const REPLY_MIN = 3;
const TITLE_MAX = 120;

const KIND_LABEL: Record<DiscussionType, string> = {
  post: "Discussion",
  review: "Review",
  recommendation: "Recommendation"
};

const BODY_LABEL: Record<DiscussionType, string> = {
  post: "What do you want to talk about?",
  review: "Your review",
  recommendation: "Why do you recommend it?"
};

interface DiscussionComposerProps {
  kinds: DiscussionType[];
  context: DiscussionContext;
  comicId?: string;
  chapterId?: string;
  onCreated: (discussion: Discussion) => void;
}

export function DiscussionComposer({
  kinds,
  context,
  comicId,
  chapterId,
  onCreated
}: DiscussionComposerProps) {
  const [kind, setKind] = useState<DiscussionType>(kinds[0]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [picked, setPicked] = useState<PickedComic | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const recommendation = kind === "recommendation";
  const bodyMax = recommendation ? NOTE_MAX : BODY_MAX;
  const showPicker = context === "community" && (recommendation || kind === "review");
  const needsTitle = !recommendation;
  const ready =
    body.trim().length >= REPLY_MIN &&
    (!needsTitle || title.trim().length >= REPLY_MIN) &&
    (!recommendation || picked !== null);

  const reset = () => {
    setTitle("");
    setBody("");
    setSpoiler(false);
    setPicked(null);
    setError(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || pending) return;
    setPending(true);
    setError(null);
    setSent(null);
    const input: DiscussionInput = {
      type: kind,
      context,
      body: body.trim(),
      spoiler
    };
    if (needsTitle) input.title = title.trim();
    if (comicId) input.comic_id = comicId;
    if (chapterId) input.chapter_id = chapterId;
    if (showPicker && picked) input.comic_id = picked.id;
    try {
      const payload = await apiPost<{ data: Discussion }>("/api/discussions", input);
      onCreated(payload.data);
      setSent(
        recommendation
          ? "Recommendation published."
          : kind === "review"
            ? "Review published."
            : "Post published."
      );
      reset();
    } catch (cause) {
      const failure = cause as ApiError;
      setError(
        failure.retryAfter
          ? `${failure.message} Try again in ${failure.retryAfter}s.`
          : failure.message
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="composer" onSubmit={submit}>
      {kinds.length > 1 ? (
        <div className="composer-kind" role="group" aria-label="Content type">
          {kinds.map((option) => (
            <button
              key={option}
              type="button"
              className="chip"
              data-active={kind === option}
              aria-pressed={kind === option}
              onClick={() => {
                setKind(option);
                setError(null);
                setSent(null);
              }}
            >
              {option === "review" ? <Star size={14} /> : null}
              {option === "post" ? <MessageSquare size={14} /> : null}
              {KIND_LABEL[option]}
            </button>
          ))}
        </div>
      ) : null}

      {needsTitle ? (
        <div>
          <label className="label" htmlFor="composer-title">
            Title
          </label>
          <input
            id="composer-title"
            className="input"
            value={title}
            maxLength={TITLE_MAX}
            placeholder={kind === "review" ? "Sum up your take" : "Give your post a title"}
            onChange={(event) => setTitle(event.target.value)}
          />
          <span className="field-hint">
            {title.length}/{TITLE_MAX}
          </span>
        </div>
      ) : null}

      {showPicker ? (
        <ComicPicker
          fieldId="composer-comic"
          label={recommendation ? "Comic to recommend" : "Comic you are reviewing (optional)"}
          hint={
            recommendation
              ? "Pick a title from the Adivo catalog. The card is built from catalog data."
              : "Linking a catalog title adds its cover to your review."
          }
          value={picked}
          onPick={setPicked}
        />
      ) : null}

      <div>
        <label className="label" htmlFor="composer-body">
          {BODY_LABEL[kind]}
        </label>
        <textarea
          id="composer-body"
          className="input input-area"
          rows={recommendation ? 3 : 4}
          value={body}
          maxLength={bodyMax}
          placeholder={
            recommendation
              ? "Say what makes it worth reading. Keep major turns behind the spoiler flag."
              : "Write in plain text. Links and markup are not rendered."
          }
          onChange={(event) => setBody(event.target.value)}
        />
        <span className="field-hint">
          {body.length}/{bodyMax} · minimum {REPLY_MIN} characters
        </span>
      </div>

      <div className="setting-row">
        <div className="setting-text">
          <strong>Contains spoilers</strong>
          <span>Readers must tap to reveal the text.</span>
        </div>
        <button
          id="composer-spoiler"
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

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {sent ? (
        <p className="form-note" role="status">
          {sent}
        </p>
      ) : null}

      <div className="composer-actions">
        <button className="btn btn-primary btn-sm" type="submit" disabled={!ready || pending}>
          <Send size={15} />
          {pending ? "Publishing…" : recommendation ? "Post recommendation" : "Publish"}
        </button>
        {title || body || picked ? (
          <button className="btn btn-ghost btn-sm" type="button" onClick={reset} disabled={pending}>
            Clear
          </button>
        ) : null}
      </div>
    </form>
  );
}
