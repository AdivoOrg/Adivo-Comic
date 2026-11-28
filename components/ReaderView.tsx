"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  List,
  RefreshCw,
  Settings as SettingsIcon,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiscussionFeed } from "@/components/community/DiscussionFeed";
import { ReactionBar } from "@/components/ReactionBar";
import { ErrorState } from "@/components/StateViews";
import { apiGet } from "@/lib/apiClient";
import { chapterLabel, formatFullDate, languageName } from "@/lib/format";
import { useAccount } from "@/lib/useAccount";
import { useAuth } from "@/lib/useAuth";
import type { ChapterGroup, ReaderPayload } from "@/lib/types";

interface ReaderViewProps {
  comicId: string;
  chapterId: string;
  lang: string | null;
  resumePage: number | null;
}

type PageGap = "none" | "small" | "medium" | "large";
type PageStatus = "loading" | "ready" | "error";

const GAP_PX: Record<PageGap, number> = { none: 0, small: 8, medium: 16, large: 28 };
const SHEET_WINDOW = 40;
const SHEET_STEP = 80;

export function ReaderView(props: ReaderViewProps) {
  const [attempt, setAttempt] = useState(0);
  const sessionKey = `${props.comicId}:${props.chapterId}:${attempt}`;
  return (
    <ReaderSession
      key={sessionKey}
      {...props}
      onRetry={() => setAttempt((current) => current + 1)}
    />
  );
}

interface ReaderSessionProps extends ReaderViewProps {
  onRetry: () => void;
}

function ReaderSession({ comicId, chapterId, lang, resumePage, onRetry }: ReaderSessionProps) {
  const router = useRouter();
  const { user } = useAuth();
  const { reader, recordHistory, saveReader } = useAccount();
  const [state, setState] = useState<{
    loaded: boolean;
    error: string | null;
    payload: ReaderPayload | null;
    groups: ChapterGroup[];
  }>({ loaded: false, error: null, payload: null, groups: [] });
  const [chromeHidden, setChromeHidden] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const [panel, setPanel] = useState<"none" | "chapters" | "settings">("none");
  const [sheetHead, setSheetHead] = useState(SHEET_WINDOW);
  const [sheetTail, setSheetTail] = useState(SHEET_WINDOW);
  const sheetBodyRef = useRef<HTMLDivElement | null>(null);
  const sheetActiveRef = useRef<HTMLAnchorElement | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [fullscreenNote, setFullscreenNote] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageStatus, setPageStatus] = useState<Record<number, PageStatus>>({});
  const [reloads, setReloads] = useState<Record<number, number>>({});
  const [slowNotice, setSlowNotice] = useState(false);
  const resumed = useRef(false);
  const lastScrollY = useRef(0);
  const loadStartedAt = useRef(0);
  const loadingCountRef = useRef(0);
  const imageRefs = useRef<(HTMLImageElement | null)[]>([]);
  const imagesRef = useRef<HTMLDivElement | null>(null);

  const pageGap = reader.page_gap as PageGap;
  const autoScroll = reader.auto_scroll;
  const autoScrollSpeed = reader.auto_scroll_speed;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiGet<{ data: ReaderPayload }>(
        `/api/chapters/${encodeURIComponent(chapterId)}?comic_id=${encodeURIComponent(comicId)}${
          lang ? `&lang=${encodeURIComponent(lang)}` : ""
        }`
      ),
      apiGet<{ data: { groups: ChapterGroup[] } }>(`/api/comics/${encodeURIComponent(comicId)}/chapters`)
    ])
      .then(([readPayload, chaptersPayload]) => {
        if (cancelled) return;
        setState({
          loaded: true,
          error: null,
          payload: readPayload.data,
          groups: chaptersPayload.data.groups
        });
      })
      .catch((caught: Error) => {
        if (cancelled) return;
        setState({ loaded: true, error: caught.message, payload: null, groups: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [comicId, chapterId, lang]);

  useEffect(() => {
    loadStartedAt.current = Date.now();
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  const payload = state.payload;
  const chapter = payload?.chapter ?? null;
  const totalPages = chapter?.pages.length ?? 0;

  const loadingCount = useMemo(
    () => Object.values(pageStatus).filter((status) => status === "loading").length,
    [pageStatus]
  );

  useEffect(() => {
    loadingCountRef.current = loadingCount;
  }, [loadingCount]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const shouldShow = loadingCountRef.current > 0 && Date.now() - loadStartedAt.current > 12_000;
      setSlowNotice((current) => (current === shouldShow ? current : shouldShow));
    }, 2_000);
    return () => window.clearInterval(timer);
  }, []);

  const activeGroup = useMemo(() => {
    const owner = state.groups.find((group) => group.chapters.some((entry) => entry.id === chapterId));
    if (owner) return owner;
    const preferred = lang && state.groups.some((group) => group.lang === lang) ? lang : null;
    if (preferred) return state.groups.find((group) => group.lang === preferred) ?? null;
    return state.groups[0] ?? null;
  }, [state.groups, chapterId, lang]);

  const sheetChapters = useMemo(() => {
    if (!activeGroup) return [];
    return [...activeGroup.chapters].sort((left, right) => (left.number ?? -1) - (right.number ?? -1));
  }, [activeGroup]);

  const sheetAnchor = useMemo(() => {
    const index = sheetChapters.findIndex((entry) => entry.id === chapterId);
    return index >= 0 ? index : 0;
  }, [sheetChapters, chapterId]);

  const sheetStart = Math.max(0, sheetAnchor - sheetHead);
  const sheetEnd = Math.min(sheetChapters.length, sheetAnchor + sheetTail + 1);
  const sheetSlice = useMemo(
    () => sheetChapters.slice(sheetStart, sheetEnd),
    [sheetChapters, sheetStart, sheetEnd]
  );
  const sheetEarlier = sheetStart;
  const sheetLater = sheetChapters.length - sheetEnd;

  useEffect(() => {
    if (panel !== "chapters") return;
    const body = sheetBodyRef.current;
    const active = sheetActiveRef.current;
    if (!body || !active) return;
    const bodyBox = body.getBoundingClientRect();
    const activeBox = active.getBoundingClientRect();
    body.scrollTop += activeBox.top - bodyBox.top - (bodyBox.height - activeBox.height) / 2;
  }, [panel, sheetAnchor]);

  const previous = payload?.previous ?? null;
  const next = payload?.next ?? null;

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      const delta = y - lastScrollY.current;
      if (Math.abs(delta) > 12) {
        setChromeHidden(delta > 0 && y > 120);
        lastScrollY.current = y;
      }
      const images = imagesRef.current;
      if (images) {
        const bottom = images.offsetTop + images.offsetHeight;
        setAtEnd(y + window.innerHeight >= bottom - 24);
      }
      if (totalPages > 0) {
        const viewportMiddle = y + window.innerHeight * 0.5;
        let page = 1;
        imageRefs.current.forEach((node, index) => {
          if (node && node.offsetTop <= viewportMiddle) page = index + 1;
        });
        setCurrentPage(Math.min(page, totalPages));
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [totalPages]);

  useEffect(() => {
    if (!user || !chapter || totalPages === 0 || resumed.current) return;
    resumed.current = true;
    const target = Math.min(Math.max(resumePage ?? 0, 0), totalPages - 1);
    void recordHistory({
      comic_id: comicId,
      chapter_id: chapterId,
      page: target,
      page_count: totalPages
    });
    if (target <= 0) return;
    const timer = window.setTimeout(() => {
      const node = imageRefs.current[target];
      if (node) window.scrollTo({ top: node.offsetTop - 60, behavior: "auto" });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [user, chapter, resumePage, totalPages, comicId, chapterId, recordHistory]);

  useEffect(() => {
    if (!user || !chapter || totalPages === 0) return;
    void recordHistory({
      comic_id: comicId,
      chapter_id: chapterId,
      page: currentPage - 1,
      page_count: totalPages
    });
  }, [user, chapter, currentPage, totalPages, comicId, chapterId, recordHistory]);

  useEffect(() => {
    if (!user || !chapter || totalPages === 0) return;
    const flush = () => {
      void recordHistory({
        comic_id: comicId,
        chapter_id: chapterId,
        page: currentPage - 1,
        page_count: totalPages,
        client_updated_at: Date.now()
      });
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [user, chapter, currentPage, totalPages, comicId, chapterId, recordHistory]);

  useEffect(() => {
    if (!autoScroll) return;
    let frame = 0;
    const step = () => {
      window.scrollBy(0, autoScrollSpeed * 0.6);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [autoScroll, autoScrollSpeed]);

  const toggleFocusMode = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (!document.fullscreenEnabled) {
      setFullscreenNote(true);
      setFocusMode(true);
      setChromeHidden(true);
      return;
    }
    void document.documentElement.requestFullscreen().catch(() => {
      setFullscreenNote(true);
      setFocusMode(true);
      setChromeHidden(true);
    });
  }, []);

  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) {
        setFocusMode(false);
        setChromeHidden(false);
      } else {
        setFocusMode(true);
        setChromeHidden(true);
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const goTo = useCallback(
    (target: { id: string; lang: string } | null) => {
      if (!target) return;
      router.push(`/read/${comicId}/${target.id}?lang=${encodeURIComponent(target.lang)}`);
    },
    [comicId, router]
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      ) {
        return;
      }
      if (event.key === "Escape") {
        if (panel !== "none") {
          setPanel("none");
          return;
        }
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (panel !== "none") return;
      if (event.key === "ArrowLeft") goTo(previous);
      if (event.key === "ArrowRight") goTo(next);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [panel, previous, next, goTo]);

  const revealChrome = useCallback(() => {
    if (focusMode && document.fullscreenElement) return;
    setChromeHidden(false);
  }, [focusMode]);

  const jump = (target: "top" | "bottom") => {
    window.scrollTo({ top: target === "top" ? 0 : document.body.scrollHeight, behavior: "smooth" });
  };

  const retryPage = (index: number) => {
    setPageStatus((current) => ({ ...current, [index]: "loading" }));
    setReloads((current) => ({ ...current, [index]: (current[index] ?? 0) + 1 }));
  };

  if (!state.loaded) {
    return (
      <div className="reader-page">
        <div
          className="skeleton"
          style={{ width: "100%", maxWidth: 860, margin: "0 auto", aspectRatio: "3 / 4" }}
          aria-hidden="true"
        />
      </div>
    );
  }

  if (state.error || !chapter || !payload) {
    return (
      <div className="reader-page container">
        <ErrorState message={state.error ?? "Chapter unavailable."} onRetry={onRetry} />
      </div>
    );
  }

  const hidden = chromeHidden || atEnd;
  const comicTitle = payload.comic.title ?? "Comic";

  return (
    <div className="reader-page" onPointerDown={panel === "none" ? revealChrome : undefined}>
      <header className="reader-header" data-hidden={chromeHidden}>
        <Link className="icon-btn" href={`/comic/${comicId}`} aria-label="Back to comic detail">
          <ArrowLeft size={20} />
        </Link>
        <div className="reader-title">
          {comicTitle} · {chapterLabel(chapter.number, chapter.title)}
        </div>
        <div className="reader-header-actions">
          <button
            className="icon-btn"
            type="button"
            aria-label="Chapter list"
            aria-expanded={panel === "chapters"}
            onClick={() => setPanel(panel === "chapters" ? "none" : "chapters")}
          >
            <List size={20} />
          </button>
          <button
            className="icon-btn"
            type="button"
            aria-label="Reader settings"
            aria-expanded={panel === "settings"}
            onClick={() => setPanel(panel === "settings" ? "none" : "settings")}
          >
            <SettingsIcon size={20} />
          </button>
        </div>
      </header>

      {slowNotice ? (
        <p className="reader-slow" role="status">
          Slow connection — some pages are still loading.
        </p>
      ) : null}

      <div
        className="reader-images"
        ref={imagesRef}
        data-fit={reader.fit_width ? "width" : "natural"}
        style={{ gap: GAP_PX[pageGap], paddingTop: 54 }}
      >
        {chapter.pages.map((page, index) => {
          const status = pageStatus[index] ?? "loading";
          const ratio = page.width && page.height ? `${page.width} / ${page.height}` : "3 / 4";
          return (
            <div
              className="reader-tile"
              key={`${page.page}:${reloads[index] ?? 0}`}
              style={{ aspectRatio: ratio }}
            >
              {status === "error" ? (
                <div className="page-error">
                  <span>Page {page.page} failed to load.</span>
                  <button className="btn btn-secondary btn-sm" type="button" onClick={() => retryPage(index)}>
                    <RefreshCw size={14} />
                    Retry
                  </button>
                </div>
              ) : (
                <>
                  {status === "loading" ? (
                    <span className="page-loading" aria-hidden="true">
                      Loading page {page.page}…
                    </span>
                  ) : null}
                  <Image
                    src={page.url}
                    alt={`Page ${page.page}`}
                    width={page.width ?? 900}
                    height={page.height ?? 1200}
                    sizes="(max-width: 860px) 100vw, 860px"
                    loading={index < 2 ? "eager" : "lazy"}
                    decoding="async"
                    fetchPriority={index < 2 ? "high" : undefined}
                    data-ready={status === "ready"}
                    onLoad={() =>
                      setPageStatus((current) =>
                        current[index] === "ready" ? current : { ...current, [index]: "ready" }
                      )
                    }
                    onError={() => setPageStatus((current) => ({ ...current, [index]: "error" }))}
                    ref={(node) => {
                      imageRefs.current[index] = node;
                    }}
                  />
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="reader-end">
        <div className="reader-end-nav">
          {previous ? (
            <Link
              className="btn btn-secondary"
              href={`/read/${comicId}/${previous.id}?lang=${encodeURIComponent(previous.lang)}`}
            >
              Previous
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link
              className="btn btn-primary"
              href={`/read/${comicId}/${next.id}?lang=${encodeURIComponent(next.lang)}`}
            >
              Next
            </Link>
          ) : (
            <Link className="btn btn-secondary" href={`/comic/${comicId}`}>
              Back to detail
            </Link>
          )}
        </div>
        <ReactionBar chapterId={chapterId} initialCounts={payload.reactions} />
        <DiscussionFeed
          context="chapter"
          comicId={comicId}
          chapterId={chapterId}
          heading="Comments"
          composerKind="post"
          composerTitle="Join the chapter talk"
          emptyTitle="No comments yet"
          emptyMessage="Share your take on this chapter with other readers."
        />
      </div>

      <div className="reader-scroll-controls" data-hidden={hidden}>
        <button className="icon-btn" type="button" aria-label="Scroll to top" onClick={() => jump("top")}>
          <ArrowUp size={18} />
        </button>
        <button className="icon-btn" type="button" aria-label="Scroll to bottom" onClick={() => jump("bottom")}>
          <ArrowDown size={18} />
        </button>
      </div>

      <div className="reader-bar" data-hidden={hidden}>
        {previous ? (
          <Link
            className="btn btn-secondary btn-sm"
            href={`/read/${comicId}/${previous.id}?lang=${encodeURIComponent(previous.lang)}`}
          >
            Previous
          </Link>
        ) : (
          <span />
        )}
        <span className="reader-progress">
          Page {currentPage} / {totalPages}
        </span>
        {next ? (
          <Link
            className="btn btn-primary btn-sm"
            href={`/read/${comicId}/${next.id}?lang=${encodeURIComponent(next.lang)}`}
          >
            Next
          </Link>
        ) : (
          <Link className="btn btn-secondary btn-sm" href={`/comic/${comicId}`}>
            Detail
          </Link>
        )}
      </div>

      {panel !== "none" ? (
        <button
          className="sheet-scrim"
          type="button"
          aria-label="Close panel"
          onClick={() => setPanel("none")}
        />
      ) : null}

      {panel === "chapters" ? (
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Chapter list">
          <div className="sheet-head">
            <span>Chapters{activeGroup ? ` · ${languageName(activeGroup.lang)}` : ""}</span>
            <button
              className="icon-btn"
              type="button"
              aria-label="Close chapter list"
              onClick={() => setPanel("none")}
            >
              <X size={18} />
            </button>
          </div>
          <div className="sheet-body" ref={sheetBodyRef}>
            {sheetChapters.length === 0 ? (
              <p className="sheet-empty">No chapters in this language group.</p>
            ) : (
              <>
                {sheetEarlier > 0 ? (
                  <button
                    className="btn btn-secondary btn-sm sheet-more"
                    type="button"
                    onClick={() => setSheetHead((current) => current + SHEET_STEP)}
                  >
                    Show {Math.min(SHEET_STEP, sheetEarlier)} earlier chapters
                  </button>
                ) : null}
                {sheetSlice.map((entry) => (
                  <Link
                    key={entry.id}
                    ref={entry.id === chapterId ? sheetActiveRef : undefined}
                    className="sheet-item"
                    data-active={entry.id === chapterId}
                    href={`/read/${comicId}/${entry.id}?lang=${encodeURIComponent(entry.lang)}`}
                  >
                    <span className="sheet-item-title">{chapterLabel(entry.number, entry.title)}</span>
                    <span className="sheet-item-date">{formatFullDate(entry.date)}</span>
                  </Link>
                ))}
                {sheetLater > 0 ? (
                  <button
                    className="btn btn-secondary btn-sm sheet-more"
                    type="button"
                    onClick={() => setSheetTail((current) => current + SHEET_STEP)}
                  >
                    Show {Math.min(SHEET_STEP, sheetLater)} later chapters
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}

      {panel === "settings" ? (
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Reader settings">
          <div className="sheet-head">
            <span>Settings</span>
            <button
              className="icon-btn"
              type="button"
              aria-label="Close settings"
              onClick={() => setPanel("none")}
            >
              <X size={18} />
            </button>
          </div>
          <div className="sheet-body sheet-settings">
            <div className="setting-row">
              <div className="setting-text">
                <strong>Focus mode</strong>
                <span>
                  {fullscreenNote
                    ? "Fullscreen is unavailable here, so focus mode hides the interface instead."
                    : "Uses your browser fullscreen for an uninterrupted read."}
                </span>
              </div>
              <button
                className="toggle"
                type="button"
                role="switch"
                aria-checked={focusMode}
                data-on={focusMode}
                onClick={toggleFocusMode}
              >
                <span className="toggle-knob" />
              </button>
            </div>
            <div className="setting-row">
              <div className="setting-text">
                <strong>Auto-scroll</strong>
                <span>Keep the page moving at a steady pace.</span>
              </div>
              <button
                className="toggle"
                type="button"
                role="switch"
                aria-checked={autoScroll}
                data-on={autoScroll}
                onClick={() => void saveReader({ auto_scroll: !autoScroll })}
              >
                <span className="toggle-knob" />
              </button>
            </div>
            {autoScroll ? (
              <div className="sheet-field">
                <span className="label">Scroll speed {autoScrollSpeed}</span>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={autoScrollSpeed}
                  aria-label="Auto-scroll speed"
                  onChange={(event) => void saveReader({ auto_scroll_speed: Number(event.target.value) })}
                />
              </div>
            ) : null}
            <div className="sheet-field">
              <span className="label">Page gap</span>
              <select
                className="select"
                value={pageGap}
                aria-label="Page gap"
                onChange={(event) => void saveReader({ page_gap: event.target.value as PageGap })}
              >
                <option value="none">None</option>
                <option value="small">Small</option>
                <option value="medium">Medium</option>
                <option value="large">Large</option>
              </select>
            </div>
            <p className="sheet-hint">
              Keyboard: left and right arrows switch chapters, Escape closes this panel.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
