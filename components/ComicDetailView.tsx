"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Bookmark, BookmarkCheck, X } from "lucide-react";
import { CountryFlag, hasCountryFlag } from "@/components/CountryFlag";
import { ComicCard } from "@/components/ComicCard";
import { DiscussionFeed } from "@/components/community/DiscussionFeed";
import { ErrorState, StateView } from "@/components/StateViews";
import { apiGet } from "@/lib/apiClient";
import { chapterLabel, formatFullDate, languageName } from "@/lib/format";
import { heroPalette, type HeroPalette } from "@/lib/palette";
import { useAccount } from "@/lib/useAccount";
import { useAuth } from "@/lib/useAuth";
import type { Chapter, ChapterGroup, ComicCard as ComicCardModel, ComicDetail, LibraryStatus } from "@/lib/types";

const CHAPTER_BATCH = 60;
const CHAPTER_STEP = 120;

const STATUS_CHOICES: { value: LibraryStatus; label: string }[] = [
  { value: "reading", label: "Reading" },
  { value: "planning", label: "Plan to read" },
  { value: "paused", label: "Paused" },
  { value: "completed", label: "Completed" },
  { value: "dropped", label: "Dropped" }
];

interface DetailState {
  key: string;
  error: string | null;
  detail: ComicDetail | null;
}

interface ChaptersState {
  key: string;
  error: string | null;
  groups: ChapterGroup[];
}

interface SimilarState {
  key: string;
  items: ComicCardModel[];
}

interface ComicDetailViewProps {
  comicId: string;
}

export function ComicDetailView({ comicId }: ComicDetailViewProps) {
  const searchParams = useSearchParams();
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${comicId}:${attempt}`;
  const [detailState, setDetailState] = useState<DetailState>({ key: "", error: null, detail: null });
  const [chaptersState, setChaptersState] = useState<ChaptersState>({ key: "", error: null, groups: [] });
  const [similarState, setSimilarState] = useState<SimilarState>({ key: "", items: [] });
  const [palette, setPalette] = useState<HeroPalette | null>(null);
  const [activeLang, setActiveLang] = useState<string | null>(searchParams.get("lang"));
  const [filter, setFilter] = useState("");
  const [chapterLimit, setChapterLimit] = useState(CHAPTER_BATCH);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void apiGet<{ data: ComicDetail }>(`/api/comics/${comicId}`)
      .then((payload) => {
        if (!cancelled) setDetailState({ key: requestKey, error: null, detail: payload.data });
      })
      .catch((caught: Error) => {
        if (!cancelled) setDetailState({ key: requestKey, error: caught.message, detail: null });
      });
    return () => {
      cancelled = true;
    };
  }, [comicId, attempt, requestKey]);

  useEffect(() => {
    let cancelled = false;
    void apiGet<{ data: { groups: ChapterGroup[]; total: number } }>(`/api/comics/${comicId}/chapters`)
      .then((payload) => {
        if (!cancelled) setChaptersState({ key: requestKey, error: null, groups: payload.data.groups });
      })
      .catch((caught: Error) => {
        if (!cancelled) setChaptersState({ key: requestKey, error: caught.message, groups: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [comicId, attempt, requestKey]);

  useEffect(() => {
    let cancelled = false;
    void apiGet<{ data: ComicCardModel[] }>(`/api/comics/${comicId}/similar`)
      .then((payload) => {
        if (!cancelled) setSimilarState({ key: requestKey, items: payload.data });
      })
      .catch(() => {
        if (!cancelled) setSimilarState({ key: requestKey, items: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [comicId, attempt, requestKey]);

  const poster = detailState.detail?.poster ?? null;

  useEffect(() => {
    if (!poster) return;
    let cancelled = false;
    void heroPalette(`/_next/image?url=${encodeURIComponent(poster)}&w=256&q=60`).then((next) => {
      if (!cancelled) setPalette(next);
    });
    return () => {
      cancelled = true;
    };
  }, [poster]);

  const groups = chaptersState.groups;

  const resolvedLang = useMemo(() => {
    if (activeLang && groups.some((group) => group.lang === activeLang)) return activeLang;
    if (groups.some((group) => group.lang === "en")) return "en";
    return groups[0]?.lang ?? null;
  }, [activeLang, groups]);

  const activeGroup = useMemo(
    () => groups.find((entry) => entry.lang === resolvedLang) ?? null,
    [groups, resolvedLang]
  );

  const filterActive = filter.trim().length > 0;

  const matchingChapters = useMemo(() => {
    if (!activeGroup) return [];
    const term = filter.trim().toLowerCase();
    if (!term) return activeGroup.chapters;
    return activeGroup.chapters.filter((chapter) => {
      const label = chapterLabel(chapter.number, chapter.title).toLowerCase();
      const number = chapter.number === null ? "" : String(chapter.number);
      return label.includes(term) || number.includes(term);
    });
  }, [activeGroup, filter]);

  const visibleChapters = useMemo(
    () => (filterActive ? matchingChapters : matchingChapters.slice(0, chapterLimit)),
    [filterActive, matchingChapters, chapterLimit]
  );

  const remainingChapters = filterActive ? 0 : Math.max(matchingChapters.length - visibleChapters.length, 0);

  const resetChapterBatch = useCallback(() => setChapterLimit(CHAPTER_BATCH), []);

  const firstChapter = activeGroup && activeGroup.chapters.length > 0
    ? activeGroup.chapters[activeGroup.chapters.length - 1]
    : null;

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const { user, ready } = useAuth();
  const { library, libraryLoaded, toggleSaved, setLibraryStatus, history, historyLoaded } = useAccount();
  const savedEntry = useMemo(() => {
    const id = detailState.detail?.id;
    if (!id) return null;
    return library.find((entry) => entry.comic_id === id) ?? null;
  }, [library, detailState.detail]);

  const progressEntry = useMemo(() => {
    if (!user) return null;
    return history.find((entry) => entry.comic_id === comicId) ?? null;
  }, [history, user, comicId]);

  const continueTarget = useMemo(() => {
    if (!progressEntry) return null;
    const group = groups.find((entry) =>
      entry.chapters.some((chapter) => chapter.id === progressEntry.chapter_id)
    );
    const lang = group?.lang ?? progressEntry.lang;
    const page = progressEntry.page > 0 ? `&page=${progressEntry.page}` : "";
    return {
      href: `/read/${comicId}/${progressEntry.chapter_id}?lang=${encodeURIComponent(lang)}${page}`,
      label: progressEntry.chapter_label
    };
  }, [progressEntry, groups, comicId]);

  const loading = detailState.key !== requestKey;
  const chaptersLoading = chaptersState.key !== requestKey;

  if (loading) {
    return (
      <div className="container">
        <div className="skeleton" style={{ width: "100%", aspectRatio: "16 / 9" }} aria-hidden="true" />
        <div className="skeleton skeleton-title" style={{ marginTop: 24 }} aria-hidden="true" />
        <div className="skeleton skeleton-line" style={{ width: "70%" }} aria-hidden="true" />
      </div>
    );
  }

  if (detailState.error || !detailState.detail) {
    return (
      <div className="container">
        <ErrorState message={detailState.error ?? "Comic not found."} onRetry={retry} />
      </div>
    );
  }

  const detail = detailState.detail;
  const gradient = palette
    ? `linear-gradient(180deg, ${palette.from}cc 0%, ${palette.to}f2 62%, var(--bg) 100%)`
    : "linear-gradient(180deg, rgba(75,63,134,0.75) 0%, rgba(23,22,28,0.94) 62%, var(--bg) 100%)";
  const synopsis = detail.synopsis ?? "";
  const longSynopsis = synopsis.length > 420;
  const clamped = !expanded && longSynopsis;
  const filterTerm = filter.trim();

  return (
    <div>
      <div className="container hero-wrap">
        <div className="hero">
          <div className="hero-media">
            {detail.poster ? <Image src={detail.poster} alt="" fill priority fetchPriority="high" sizes="100vw" /> : null}
          </div>
          <div className="hero-gradient" style={{ background: gradient }} />
          <div className="hero-content">
            <div className="hero-card">
              <div className="hero-poster" style={{ position: "relative" }}>
                {detail.poster ? <Image src={detail.poster} alt="" fill sizes="150px" /> : null}
              </div>
              <h1 className="hero-title">{detail.title}</h1>
              <p className="hero-meta">
                {hasCountryFlag(detail.kind) ? (
                  <span style={{ position: "relative", width: 20, height: 14, display: "inline-block" }}>
                    <CountryFlag kind={detail.kind} />
                  </span>
                ) : null}
                {detail.status ? <span>{detail.status.charAt(0).toUpperCase() + detail.status.slice(1)}</span> : null}
                {detail.rating > 0 ? <span>★ {detail.rating.toFixed(1)}</span> : null}
                {detail.year ? <span>{detail.year}</span> : null}
              </p>
              {detail.genres.length > 0 ? (
                <p className="hero-meta">{detail.genres.slice(0, 4).map((genre) => genre.name).join(" · ")}</p>
              ) : null}
              <div className="hero-actions">
                {continueTarget ? (
                  <Link className="btn btn-primary" href={continueTarget.href}>
                    Continue {continueTarget.label}
                  </Link>
                ) : firstChapter ? (
                  <Link
                    className="btn btn-primary"
                    href={`/read/${detail.id}/${firstChapter.id}?lang=${encodeURIComponent(firstChapter.lang)}`}
                  >
                    Start {chapterLabel(firstChapter.number, firstChapter.title)}
                  </Link>
                ) : null}
                <button
                  className="btn btn-secondary"
                  type="button"
                  aria-pressed={savedEntry !== null}
                  disabled={!user || !libraryLoaded}
                  onClick={() => void toggleSaved(detail.id, detail.title)}
                >
                  {savedEntry ? (
                    <>
                      <BookmarkCheck size={16} />
                      Saved
                    </>
                  ) : (
                    <>
                      <Bookmark size={16} />
                      {user ? "Save" : "Sign in to save"}
                    </>
                  )}
                </button>
              </div>
              {savedEntry ? (
                <div className="hero-status">
                  <label className="label" htmlFor="library-status">
                    Reading status
                  </label>
                  <select
                    id="library-status"
                    className="select select-sm"
                    value={savedEntry.status}
                    onChange={(event) =>
                      void setLibraryStatus(detail.id, event.target.value as LibraryStatus)
                    }
                  >
                    {STATUS_CHOICES.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <div className="container">
        <section className="section" style={{ paddingTop: 18 }}>
          <dl className="meta-rows">
            <div className="meta-row">
              <dt>Type</dt>
              <dd>{detail.kind.charAt(0).toUpperCase() + detail.kind.slice(1)}</dd>
            </div>
            <div className="meta-row">
              <dt>Status</dt>
              <dd>{detail.status ? detail.status.charAt(0).toUpperCase() + detail.status.slice(1) : "Unknown"}</dd>
            </div>
            {detail.year ? (
              <div className="meta-row">
                <dt>Year</dt>
                <dd>{detail.year}</dd>
              </div>
            ) : null}
            {detail.rating > 0 ? (
              <div className="meta-row">
                <dt>Rating</dt>
                <dd>
                  {detail.rating.toFixed(1)}
                  {detail.rating_count ? ` (${detail.rating_count.toLocaleString("en-US")})` : ""}
                </dd>
              </div>
            ) : null}
            {detail.authors.length > 0 ? (
              <div className="meta-row">
                <dt>Authors</dt>
                <dd>{detail.authors.join(", ")}</dd>
              </div>
            ) : null}
            {detail.artists.length > 0 ? (
              <div className="meta-row">
                <dt>Artists</dt>
                <dd>{detail.artists.join(", ")}</dd>
              </div>
            ) : null}
            {detail.genres.length > 0 ? (
              <div className="meta-row">
                <dt>Genres</dt>
                <dd>{detail.genres.map((genre) => genre.name).join(", ")}</dd>
              </div>
            ) : null}
            {detail.tags.length > 0 ? (
              <div className="meta-row">
                <dt>Tags</dt>
                <dd>{detail.tags.slice(0, 8).map((tag) => tag.name).join(", ")}</dd>
              </div>
            ) : null}
            {detail.follows_total ? (
              <div className="meta-row">
                <dt>Follows</dt>
                <dd>{detail.follows_total.toLocaleString("en-US")}</dd>
              </div>
            ) : null}
            {groups.length > 0 ? (
              <div className="meta-row">
                <dt>Languages</dt>
                <dd>{groups.map((group) => languageName(group.lang)).join(", ")}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="section">
          <div className="section-head">
            <h2 className="section-title">Chapters</h2>
            {groups.length > 1 ? (
              <div className="lang-tabs" role="tablist" aria-label="Chapter language">
                {groups.map((group) => (
                  <button
                    key={group.lang}
                    role="tab"
                    type="button"
                    aria-selected={group.lang === resolvedLang}
                    data-active={group.lang === resolvedLang}
                    onClick={() => {
                      setActiveLang(group.lang);
                      resetChapterBatch();
                    }}
                  >
                    {languageName(group.lang)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="chapter-toolbar">
            <input
              className="input"
              placeholder="Filter by number or title"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                resetChapterBatch();
              }}
              aria-label="Filter chapters by number or title"
            />
            {filterTerm ? (
              <span className="filter-flag" role="status">
                Filter “{filterTerm}” · {matchingChapters.length} of {activeGroup?.chapters.length ?? 0}
                <button
                  className="filter-clear"
                  type="button"
                  aria-label="Clear chapter filter"
                  onClick={() => {
                    setFilter("");
                    resetChapterBatch();
                  }}
                >
                  <X size={14} />
                </button>
              </span>
            ) : null}
          </div>
          {chaptersLoading ? (
            <div className="skeleton skeleton-line" style={{ width: "100%" }} aria-hidden="true" />
          ) : chaptersState.error ? (
            <ErrorState message={chaptersState.error} onRetry={retry} />
          ) : groups.length === 0 ? (
            <StateView title="No chapters yet" message="This title has no chapter list available right now." />
          ) : visibleChapters.length === 0 ? (
            <StateView
              title="No chapters match"
              message="Adjust or clear the filter to see the chapter list."
              action={
                filterTerm ? (
                  <button
                    className="btn btn-secondary btn-sm"
                    type="button"
                    onClick={() => {
                      setFilter("");
                      resetChapterBatch();
                    }}
                  >
                    Clear filter
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="chapter-grid">
              {visibleChapters.map((chapter: Chapter) => (
                <Link
                  key={chapter.id}
                  className="chapter-cell"
                  href={`/read/${detail.id}/${chapter.id}?lang=${encodeURIComponent(chapter.lang)}`}
                >
                  <span className="chapter-cell-title">{chapterLabel(chapter.number, chapter.title)}</span>
                  <span className="chapter-cell-date">{formatFullDate(chapter.date)}</span>
                </Link>
              ))}
              {remainingChapters > 0 ? (
                <button
                  className="btn btn-secondary chapter-more"
                  type="button"
                  onClick={() => setChapterLimit((current) => current + CHAPTER_STEP)}
                >
                  Show more chapters · {remainingChapters} remaining
                </button>
              ) : null}
            </div>
          )}
        </section>

        <DiscussionFeed
          context="comic"
          comicId={detail.id}
          heading="Reviews"
          composerKind="review"
          composerTitle="Share your review"
          emptyTitle="No reviews yet"
          emptyMessage="Be the first to review this comic for other readers."
        />

        {similarState.items.length > 0 ? (
          <section className="section">
            <div className="section-head">
              <h2 className="section-title">Related comics</h2>
            </div>
            <div className="rail" role="list">
              {similarState.items.slice(0, 10).map((comic) => (
                <ComicCard key={comic.id} comic={comic} rail />
              ))}
            </div>
          </section>
        ) : null}

        {synopsis ? (
          <section className="section" style={{ paddingBottom: 24 }}>
            <h2 className="section-title">Synopsis</h2>
            <p
              className="synopsis-text"
              data-clamped={clamped ? "true" : "false"}
            >
              {synopsis}
            </p>
            {longSynopsis ? (
              <button className="auth-link" style={{ marginTop: 8 }} type="button" onClick={() => setExpanded(!expanded)}>
                {expanded ? "Show less" : "Read more"}
              </button>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
