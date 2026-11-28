"use client";

import Image from "next/image";
import Link from "next/link";
import { useMemo, useState } from "react";
import { BookMarked, History, Trash2 } from "lucide-react";
import { ErrorState, StateView } from "@/components/StateViews";
import { relativeTime } from "@/lib/format";
import { useAccount } from "@/lib/useAccount";
import { useAuth } from "@/lib/useAuth";
import type { HistoryEntry, LibraryEntry, LibraryStatus } from "@/lib/types";

type Tab = "saved" | "history";

const STATUS_ORDER: LibraryStatus[] = ["reading", "planning", "paused", "completed", "dropped"];

const STATUS_LABEL: Record<LibraryStatus, string> = {
  reading: "Reading",
  planning: "Plan to read",
  paused: "Paused",
  completed: "Completed",
  dropped: "Dropped"
};

const TYPE_LABEL: Record<string, string> = {
  manga: "Manga",
  manhwa: "Manhwa",
  manhua: "Manhua",
  other: "Other"
};

function Poster({ entry, size }: { entry: { poster: string; title: string }; size: number }) {
  if (!entry.poster) {
    return (
      <div className="library-thumb library-thumb-empty" style={{ width: size, height: size * 1.42 }}>
        {entry.title.slice(0, 2).toUpperCase()}
      </div>
    );
  }
  return (
    <div className="library-thumb" style={{ width: size, height: size * 1.42 }}>
      <Image
        src={entry.poster}
        alt=""
        fill
        sizes={`${size}px`}
        referrerPolicy="no-referrer"
        unoptimized
      />
    </div>
  );
}

function SavedRow({ entry }: { entry: LibraryEntry }) {
  const { setLibraryStatus, removeLibraryEntry } = useAccount();
  return (
    <li className="library-row">
      <Poster entry={entry} size={54} />
      <div className="library-row-main">
        <Link className="library-row-title" href={`/comic/${entry.comic_id}`}>
          {entry.title}
        </Link>
        <div className="library-row-meta">
          <span>{TYPE_LABEL[entry.type] ?? entry.type}</span>
          <span>Saved {relativeTime(entry.saved_at)}</span>
        </div>
      </div>
      <div className="library-row-actions">
        <label className="sr-only" htmlFor={`status-${entry.comic_id}`}>
          Reading status for {entry.title}
        </label>
        <select
          id={`status-${entry.comic_id}`}
          className="select select-sm"
          value={entry.status}
          onChange={(event) => void setLibraryStatus(entry.comic_id, event.target.value as LibraryStatus)}
        >
          {STATUS_ORDER.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABEL[status]}
            </option>
          ))}
        </select>
        <button
          className="icon-btn icon-btn-plain"
          type="button"
          aria-label={`Remove ${entry.title} from library`}
          onClick={() => void removeLibraryEntry(entry.comic_id)}
        >
          <Trash2 size={17} />
        </button>
      </div>
    </li>
  );
}

function HistoryRow({ entry }: { entry: HistoryEntry }) {
  const { removeHistoryEntry } = useAccount();
  const href = `/read/${entry.comic_id}/${entry.chapter_id}?page=${Math.max(0, entry.page - 1)}`;
  return (
    <li className="library-row">
      <Poster entry={entry} size={54} />
      <div className="library-row-main">
        <Link className="library-row-title" href={`/comic/${entry.comic_id}`}>
          {entry.title}
        </Link>
        <div className="library-row-meta">
          <span>{entry.chapter_label}</span>
          <span>
            {entry.page_count > 0 ? `Page ${Math.min(entry.page + 1, entry.page_count)}/${entry.page_count}` : "Started"}
          </span>
          <span>{relativeTime(entry.updated_at)}</span>
        </div>
      </div>
      <div className="library-row-actions">
        <Link className="btn btn-secondary btn-sm" href={href}>
          Continue
        </Link>
        <button
          className="icon-btn icon-btn-plain"
          type="button"
          aria-label={`Remove ${entry.title} from history`}
          onClick={() => void removeHistoryEntry(entry.comic_id)}
        >
          <Trash2 size={17} />
        </button>
      </div>
    </li>
  );
}

export function LibraryView() {
  const { user, ready } = useAuth();
  const {
    library,
    libraryLoaded,
    libraryError,
    history,
    historyLoaded,
    historyError,
    reloadLibrary,
    reloadHistory,
    clearHistory
  } = useAccount();
  const [tab, setTab] = useState<Tab>("saved");
  const [statusFilter, setStatusFilter] = useState<LibraryStatus | "all">("all");

  const groups = useMemo(() => {
    const filtered =
      statusFilter === "all" ? library : library.filter((entry) => entry.status === statusFilter);
    return STATUS_ORDER.map((status) => ({
      status,
      items: filtered.filter((entry) => entry.status === status)
    })).filter((group) => group.items.length > 0);
  }, [library, statusFilter]);

  const counts = useMemo(() => {
    const tally: Record<string, number> = { all: library.length };
    for (const status of STATUS_ORDER) {
      tally[status] = library.filter((entry) => entry.status === status).length;
    }
    return tally;
  }, [library]);

  if (!ready) {
    return (
      <div className="container">
        <div className="page-head">
          <h1 className="page-title">Library</h1>
        </div>
        <StateView title="Preparing library" message="Checking your session…" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="container">
        <div className="page-head">
          <h1 className="page-title">Library</h1>
          <p className="page-subtitle">Saved comics and your reading history in one place.</p>
        </div>
        <StateView
          title="Your library stays with you"
          message="Sign in to sync saved comics and reading progress across devices."
          action={
            <Link className="btn btn-primary btn-sm" href="/auth">
              Sign in
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="container">
      <div className="page-head">
        <h1 className="page-title">Library</h1>
        <p className="page-subtitle">Saved comics and your reading history in one place.</p>
      </div>
      <div className="lang-tabs" role="tablist" aria-label="Library sections">
        <button
          role="tab"
          type="button"
          aria-selected={tab === "saved"}
          data-active={tab === "saved"}
          onClick={() => setTab("saved")}
        >
          <BookMarked size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
          Saved
          <span className="count-badge">{library.length}</span>
        </button>
        <button
          role="tab"
          type="button"
          aria-selected={tab === "history"}
          data-active={tab === "history"}
          onClick={() => setTab("history")}
        >
          <History size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
          History
          <span className="count-badge">{history.length}</span>
        </button>
      </div>

      {tab === "saved" ? (
        <section className="section" style={{ paddingTop: 14 }}>
          {libraryError ? (
            <ErrorState message={libraryError} onRetry={() => void reloadLibrary()} />
          ) : !libraryLoaded ? (
            <StateView title="Loading library" message="Fetching your saved comics…" />
          ) : library.length === 0 ? (
            <StateView
              title="No saved comics"
              message="Save a comic from its detail page to keep it here."
              action={
                <Link className="btn btn-secondary btn-sm" href="/explore">
                  Browse catalog
                </Link>
              }
            />
          ) : (
            <>
              <div className="chip-row chip-row-scroll" role="group" aria-label="Filter by status">
                <button
                  className="chip"
                  type="button"
                  data-active={statusFilter === "all"}
                  onClick={() => setStatusFilter("all")}
                >
                  All {counts.all}
                </button>
                {STATUS_ORDER.map((status) => (
                  <button
                    key={status}
                    className="chip"
                    type="button"
                    data-active={statusFilter === status}
                    onClick={() => setStatusFilter(status)}
                  >
                    {STATUS_LABEL[status]} {counts[status]}
                  </button>
                ))}
              </div>
              {groups.length === 0 ? (
                <StateView title="Nothing in this group" message="Choose another status filter." />
              ) : (
                groups.map((group) => (
                  <div key={group.status} className="library-group">
                    <h2 className="library-group-head">
                      {STATUS_LABEL[group.status]}
                      <span>{group.items.length}</span>
                    </h2>
                    <ul className="library-list">
                      {group.items.map((entry) => (
                        <SavedRow key={entry.comic_id} entry={entry} />
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </>
          )}
        </section>
      ) : (
        <section className="section" style={{ paddingTop: 14 }}>
          {historyError ? (
            <ErrorState message={historyError} onRetry={() => void reloadHistory()} />
          ) : !historyLoaded ? (
            <StateView title="Loading history" message="Fetching your reading progress…" />
          ) : history.length === 0 ? (
            <StateView
              title="No reading history"
              message="Chapters you read will appear here with your progress."
              action={
                <Link className="btn btn-secondary btn-sm" href="/explore">
                  Start reading
                </Link>
              }
            />
          ) : (
            <>
              <div className="library-group-head">
                <h2 className="section-title">Recently read</h2>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => void clearHistory()}>
                  Clear history
                </button>
              </div>
              <ul className="library-list">
                {history.map((entry) => (
                  <HistoryRow key={entry.comic_id} entry={entry} />
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </div>
  );
}
