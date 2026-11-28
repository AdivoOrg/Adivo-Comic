"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  MessageSquare,
  RefreshCw,
  Search,
  Trash2,
  X
} from "lucide-react";
import { apiGet, apiPatch, apiPost, type ApiError } from "@/lib/apiClient";
import { formatTimestamp, relativeTime } from "@/lib/format";
import { AdminFeedback, useAdminAction } from "@/lib/useAdminResource";
import type {
  AdminContentPage,
  AdminDiscussion,
  AdminReport,
  AdminReportPage,
  AdminReply
} from "@/lib/types";

const REPORT_STATUSES = ["open", "actioned", "dismissed"] as const;
const REPORT_TYPES = ["all", "discussion", "reply"] as const;
const CONTENT_STATUSES = ["published", "removed", "deleted"] as const;
const STATUS_TONE: Record<string, string> = {
  published: "admin-pill-ok",
  removed: "admin-pill-danger",
  deleted: ""
};
const REASONS: Record<string, string> = {
  spoiler: "Spoiler",
  spam: "Spam",
  harassment: "Harassment",
  other: "Other"
};

type ReportFilter = { status: (typeof REPORT_STATUSES)[number]; type: (typeof REPORT_TYPES)[number] };

function reasonLabel(reason: string): string {
  return REASONS[reason] ?? reason;
}

function ReportActions({
  report,
  pending,
  onResolve
}: {
  report: AdminReport;
  pending: string | null;
  onResolve: (id: string, status: "actioned" | "dismissed", note: string) => void;
}) {
  const [note, setNote] = useState("");
  const busy = pending === report.id;

  return (
    <span className="moderation-actions">
      <input
        className="input"
        value={note}
        maxLength={300}
        placeholder="Note for the audit log (optional)"
        aria-label={`Note for report ${report.id}`}
        onChange={(event) => setNote(event.target.value)}
      />
      <span className="admin-table-actions">
        <button
          className="btn btn-secondary btn-sm"
          type="button"
          disabled={busy || report.status !== "open"}
          onClick={() => onResolve(report.id, "actioned", note)}
        >
          <Check size={15} />
          Action
        </button>
        <button
          className="btn btn-secondary btn-sm"
          type="button"
          disabled={busy || report.status !== "open"}
          onClick={() => onResolve(report.id, "dismissed", note)}
        >
          <X size={15} />
          Dismiss
        </button>
      </span>
    </span>
  );
}

interface ReportListState {
  key: string;
  error: string | null;
  items: AdminReport[];
  cursor: string | null;
}

const REPORT_PAGE = 25;

function reportParams(filter: ReportFilter, cursor?: string | null): string {
  const params = new URLSearchParams({ status: filter.status, limit: String(REPORT_PAGE) });
  if (filter.type !== "all") params.set("type", filter.type);
  if (cursor) params.set("cursor", cursor);
  return params.toString();
}

export function AdminModerationView() {
  const action = useAdminAction();
  const [filter, setFilter] = useState<ReportFilter>({ status: "open", type: "all" });
  const [attempt, setAttempt] = useState(0);
  const listKey = `${filter.status}:${filter.type}:${attempt}`;
  const [list, setList] = useState<ReportListState>({ key: "", error: null, items: [], cursor: null });
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingReports = list.key !== listKey;
  const reports = list.items;
  const reportsError = list.error;
  const reportCursor = list.cursor;

  const [query, setQuery] = useState("");
  const [thread, setThread] = useState<AdminDiscussion | null>(null);
  const [replies, setReplies] = useState<AdminReply[]>([]);
  const [contextResults, setContextResults] = useState<AdminDiscussion[]>([]);
  const [contextKey, setContextKey] = useState<string | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void apiGet<AdminReportPage>(`/api/admin/reports?${reportParams(filter)}`)
      .then((payload) => {
        if (cancelled) return;
        setList({ key: listKey, error: null, items: payload.data, cursor: payload.next_cursor });
      })
      .catch((cause: Error) => {
        if (cancelled) return;
        setList({ key: listKey, error: cause.message, items: [], cursor: null });
      });
    return () => {
      cancelled = true;
    };
  }, [filter, listKey]);

  const loadMore = async () => {
    if (!list.cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const payload = await apiGet<AdminReportPage>(
        `/api/admin/reports?${reportParams(filter, list.cursor)}`
      );
      setList((current) => ({
        ...current,
        items: [...current.items, ...payload.data],
        cursor: payload.next_cursor
      }));
    } catch (cause) {
      setList((current) => ({ ...current, error: (cause as ApiError).message }));
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!thread) return;
    let active = true;
    const params = new URLSearchParams({ context: thread.context, limit: "50" });
    if (thread.comic_id) params.set("comic_id", thread.comic_id);
    if (thread.chapter_id) params.set("chapter_id", thread.chapter_id);
    void apiGet<AdminContentPage>(`/api/admin/discussions?${params.toString()}`)
      .then((payload) => {
        if (active) {
          setContextResults(payload.data);
          setContextKey(payload.context_key ?? thread.context_key);
        }
      })
      .catch(() => {
        if (active) setContextResults([]);
      });
    return () => {
      active = false;
    };
  }, [thread]);

  const refresh = () => {
    setAttempt((current) => current + 1);
    if (thread) void lookup(thread.id, true);
  };

  const lookup = async (id: string, silent?: boolean) => {
    const target = id.trim();
    if (!target) return;
    setLooking(true);
    if (!silent) {
      setThreadError(null);
      setContextResults([]);
    }
    try {
      const payload = await apiGet<{ data: AdminDiscussion; replies: AdminReply[] }>(
        `/api/admin/discussions/${encodeURIComponent(target)}`
      );
      setThread(payload.data);
      setReplies(payload.replies ?? []);
      setThreadError(null);
    } catch (error) {
      const detail = error as ApiError;
      setThread(null);
      setReplies([]);
      setContextResults([]);
      setThreadError(detail.message ?? "Thread could not be loaded.");
    } finally {
      setLooking(false);
    }
  };

  const resolveReport = async (id: string, status: "actioned" | "dismissed", note: string) => {
    const ok = await action.run(id, () => apiPatch(`/api/admin/reports/${id}`, { status, note }));
    if (ok) {
      setList((current) => ({
        ...current,
        items:
          filter.status === "open"
            ? current.items.filter((item) => item.id !== id)
            : current.items.map((item) => (item.id === id ? { ...item, status } : item))
      }));
    }
  };

  const setThreadStatus = async (id: string, status: (typeof CONTENT_STATUSES)[number]) => {
    const ok = await action.run(id, () =>
      apiPost(`/api/admin/discussions/${id}/status`, { status })
    );
    if (ok) {
      setThread((current) => (current && current.id === id ? { ...current, status } : current));
      setContextResults((current) =>
        current.map((item) => (item.id === id ? { ...item, status } : item))
      );
      setList((current) => ({
        ...current,
        items: current.items.map((item) =>
          item.target_id === id && item.status === "open" ? { ...item, status: "actioned" } : item
        )
      }));
    }
  };

  const setReplyStatus = async (replyId: string, status: (typeof CONTENT_STATUSES)[number]) => {
    if (!thread) return;
    const ok = await action.run(replyId, () =>
      apiPost(`/api/admin/discussions/${thread.id}/replies/${replyId}/status`, { status })
    );
    if (ok) {
      setReplies((current) =>
        current.map((item) => (item.id === replyId ? { ...item, status } : item))
      );
      setThread((current) =>
        current
          ? {
              ...current,
              reply_count:
                status === "published"
                  ? current.reply_count + 1
                  : current.reply_count > 0
                    ? current.reply_count - 1
                    : 0
            }
          : current
      );
    }
  };

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h1 className="admin-title">Moderation</h1>
          <p className="admin-subtitle">
            Reports, community content and reader replies in one queue. Every action you take is
            written to the audit log and, when content is hidden or restored, the author is
            notified.
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" type="button" onClick={refresh}>
          <RefreshCw size={15} />
          Refresh
        </button>
      </div>

      <AdminFeedback message={action.message} onDismiss={action.clearMessage} />
      {reportsError ? (
        <AdminFeedback message={{ text: reportsError, tone: "error" }} onDismiss={refresh} />
      ) : null}

      <div className="moderation-filters">
        <span className="chip-row" role="group" aria-label="Report status">
          {REPORT_STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              className="chip"
              data-active={filter.status === status}
              aria-pressed={filter.status === status}
              onClick={() => setFilter((current) => ({ ...current, status }))}
            >
              {status === "open" ? "Open" : status === "actioned" ? "Actioned" : "Dismissed"}
            </button>
          ))}
        </span>
        <span className="chip-row" role="group" aria-label="Report target">
          {REPORT_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              className="chip"
              data-active={filter.type === type}
              aria-pressed={filter.type === type}
              onClick={() => setFilter((current) => ({ ...current, type }))}
            >
              {type === "all" ? "All targets" : type === "discussion" ? "Threads" : "Replies"}
            </button>
          ))}
        </span>
      </div>

      <h2 className="moderation-heading">Reports</h2>
      {loadingReports ? (
        <p className="admin-loading">Loading reports…</p>
      ) : reports.length === 0 ? (
        <p className="admin-empty">
          No {filter.status} reports
          {filter.type === "all" ? "" : ` about ${filter.type === "reply" ? "replies" : "threads"}`}.
          Nothing needs your attention.
        </p>
      ) : (
        <ul className="admin-list">
          {reports.map((report) => (
            <li className="admin-list-row" key={report.id}>
              <span className="admin-list-main">
                <span className="admin-table-title">
                  {reasonLabel(report.reason)}
                  <span className={`admin-pill ${report.status === "open" ? "admin-pill-danger" : ""}`}>
                    {report.status}
                  </span>
                  <span className="admin-pill">{report.target_type}</span>
                </span>
                <span className="admin-list-body">
                  {report.content_spoiler ? "[marked as spoiler] " : ""}
                  {report.excerpt || "(no text)"}
                </span>
                {report.content_title ? (
                  <span className="admin-list-body">on “{report.content_title}”</span>
                ) : null}
                <span className="admin-list-meta">
                  <span>
                    reported by {report.reporter_username} (
                    {(report.reporter_uid ?? "").slice(0, 8)}…)
                  </span>
                  <span>
                    author uid {(report.author_uid ?? "").slice(0, 8)}… ·{" "}
                    {report.author_username}
                  </span>
                  <span>context {report.context_key}</span>
                  <span>
                    {formatTimestamp(report.created_at)} · {relativeTime(report.created_at)}
                  </span>
                  {report.detail ? <span>note: {report.detail}</span> : null}
                </span>
                <span className="admin-list-meta">
                  {report.link ? (
                    <Link className="admin-panel-link" href={report.link}>
                      <ExternalLink size={13} /> Open reader context
                    </Link>
                  ) : (
                    <span>no public link</span>
                  )}
                  <button
                    className="admin-panel-link moderation-inline"
                    type="button"
                    onClick={() => void lookup(report.discussion_id)}
                  >
                    <MessageSquare size={13} /> Load thread in console
                  </button>
                  {report.resolution ? (
                    <span>
                      resolved {relativeTime(report.resolution.at)} by{" "}
                      {report.resolution.admin.slice(0, 8)}…
                      {report.resolution.note ? ` — ${report.resolution.note}` : ""}
                    </span>
                  ) : null}
                </span>
              </span>
              <ReportActions report={report} pending={action.pending} onResolve={resolveReport} />
            </li>
          ))}
        </ul>
      )}
      {reportCursor ? (
        <div className="pagination-row">
          <button
            className="btn btn-secondary btn-sm"
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? "Loading…" : "Load more reports"}
          </button>
        </div>
      ) : null}

      <h2 className="moderation-heading">Content</h2>
      <form
        className="admin-search"
        onSubmit={(event) => {
          event.preventDefault();
          void lookup(query);
        }}
      >
        <Search size={15} />
        <input
          className="input"
          value={query}
          maxLength={80}
          placeholder="Discussion id, for example d1730000000000-ab12"
          aria-label="Discussion id"
          onChange={(event) => setQuery(event.target.value)}
        />
        <button className="btn btn-secondary btn-sm" type="submit" disabled={looking}>
          {looking ? "Loading…" : "Open"}
        </button>
      </form>
      {threadError ? (
        <AdminFeedback message={{ text: threadError, tone: "error" }} onDismiss={() => setThreadError(null)} />
      ) : null}

      {thread ? (
        <div className="moderation-thread">
          <div className="admin-panel">
            <div className="admin-panel-head">
              <h3 className="admin-panel-title">
                {thread.title || `Untitled ${thread.type}`}
                <span className={`admin-pill ${STATUS_TONE[thread.status] ?? ""}`}>{thread.status}</span>
              </h3>
              <span className="admin-table-actions">
                {thread.status === "published" ? (
                  <button
                    className="btn btn-secondary btn-sm"
                    type="button"
                    disabled={action.pending === thread.id}
                    onClick={() => void setThreadStatus(thread.id, "removed")}
                  >
                    <EyeOff size={15} />
                    Hide
                  </button>
                ) : (
                  <button
                    className="btn btn-secondary btn-sm"
                    type="button"
                    disabled={action.pending === thread.id}
                    onClick={() => void setThreadStatus(thread.id, "published")}
                  >
                    <Eye size={15} />
                    Restore
                  </button>
                )}
                <button
                  className="btn btn-danger btn-sm"
                  type="button"
                  disabled={action.pending === thread.id || thread.status === "deleted"}
                  onClick={() => void setThreadStatus(thread.id, "deleted")}
                >
                  <Trash2 size={15} />
                  Delete
                </button>
              </span>
            </div>
            <p className="admin-list-body">{thread.body || "(no body)"}</p>
            <p className="admin-list-meta">
              <span>
                {thread.author.username} · uid {thread.author_uid ?? "unknown"}
              </span>
              <span>
                {thread.type} in {thread.context_key}
              </span>
              <span>{formatTimestamp(thread.created_at)}</span>
              <span>{thread.reply_count} visible replies</span>
              {thread.edited_at ? <span>edited {relativeTime(thread.edited_at)}</span> : null}
              <Link className="admin-panel-link" href={`/community/${thread.id}`}>
                <ExternalLink size={13} /> Open thread
              </Link>
            </p>
          </div>

          <h3 className="moderation-subheading">Replies in this thread</h3>
          {replies.length === 0 ? (
            <p className="admin-empty">No replies yet.</p>
          ) : (
            <ul className="admin-list">
              {replies.map((reply) => (
                <li className="admin-list-row" key={reply.id}>
                  <span className="admin-list-main">
                    <span className="admin-table-title">
                      {reply.author.username}
                      <span className={`admin-pill ${STATUS_TONE[reply.status] ?? ""}`}>
                        {reply.status}
                      </span>
                      {reply.spoiler ? <span className="admin-pill">spoiler</span> : null}
                    </span>
                    <span className="admin-list-body">{reply.body}</span>
                    <span className="admin-list-meta">
                      <span>uid {reply.author_uid ?? "unknown"}</span>
                      <span>{formatTimestamp(reply.created_at)}</span>
                      {reply.reply_to ? <span>replying to {reply.reply_to.display_name}</span> : null}
                    </span>
                  </span>
                  <span className="admin-table-actions">
                    {reply.status === "published" ? (
                      <button
                        className="btn btn-secondary btn-sm"
                        type="button"
                        disabled={action.pending === reply.id}
                        onClick={() => void setReplyStatus(reply.id, "removed")}
                      >
                        <EyeOff size={15} />
                        Hide
                      </button>
                    ) : (
                      <button
                        className="btn btn-secondary btn-sm"
                        type="button"
                        disabled={action.pending === reply.id || reply.status === "deleted"}
                        onClick={() => void setReplyStatus(reply.id, "published")}
                      >
                        <Eye size={15} />
                        Restore
                      </button>
                    )}
                    <button
                      className="btn btn-danger btn-sm"
                      type="button"
                      disabled={action.pending === reply.id || reply.status === "deleted"}
                      onClick={() => void setReplyStatus(reply.id, "deleted")}
                    >
                      <Trash2 size={15} />
                      Delete
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}

          {contextResults.length > 0 ? (
            <>
              <h3 className="moderation-subheading">
                Other content in {contextKey ?? thread.context_key}
              </h3>
              <ul className="admin-list">
                {contextResults
                  .filter((item) => item.id !== thread.id)
                  .map((item) => (
                    <li className="admin-list-row" key={item.id}>
                      <span className="admin-list-main">
                        <span className="admin-table-title">
                          {item.title || `Untitled ${item.type}`}
                          <span className={`admin-pill ${STATUS_TONE[item.status] ?? ""}`}>
                            {item.status}
                          </span>
                        </span>
                        <span className="admin-list-body">{item.body.slice(0, 180)}</span>
                        <span className="admin-list-meta">
                          <span>{item.author.username}</span>
                          <span>{formatTimestamp(item.created_at)}</span>
                          <span>{item.reply_count} replies</span>
                        </span>
                      </span>
                      <span className="admin-table-actions">
                        <button
                          className="btn btn-secondary btn-sm"
                          type="button"
                          onClick={() => {
                            setQuery(item.id);
                            void lookup(item.id);
                          }}
                        >
                          Open
                        </button>
                      </span>
                    </li>
                  ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : (
        !threadError && <p className="admin-empty">Search a discussion id to moderate it.</p>
      )}
    </section>
  );
}
