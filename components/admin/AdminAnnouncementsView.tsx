"use client";

import { useState } from "react";
import { Archive, ArchiveRestore, Pencil, Plus, Trash2, X } from "lucide-react";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/apiClient";
import { formatTimestamp, relativeTime } from "@/lib/format";
import { AdminFeedback, useAdminAction, useAdminResource } from "@/lib/useAdminResource";
import type { AdminAnnouncement } from "@/lib/types";

const EMPTY = { title: "", body: "", link: "" };

export function AdminAnnouncementsView() {
  const resource = useAdminResource<AdminAnnouncement[]>("/api/admin/announcements", () =>
    apiGet<{ data: AdminAnnouncement[] }>("/api/admin/announcements").then((payload) => payload.data)
  );
  const action = useAdminAction();
  const [draft, setDraft] = useState(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState(EMPTY);
  const [openForm, setOpenForm] = useState(false);
  const items = resource.data ?? [];

  const startEdit = (item: AdminAnnouncement) => {
    setEditing(item.id);
    setEditDraft({ title: item.title, body: item.body, link: item.link ?? "" });
  };

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    const ok = await action.run("create", () =>
      apiPost("/api/admin/announcements", {
        title: draft.title,
        body: draft.body,
        link: draft.link.trim() ? draft.link.trim() : ""
      })
    );
    if (ok) {
      setDraft(EMPTY);
      setOpenForm(false);
      resource.reload();
    }
  };

  const saveEdit = async (id: string) => {
    const ok = await action.run(id, () =>
      apiPatch(`/api/admin/announcements/${id}`, {
        title: editDraft.title,
        body: editDraft.body,
        link: editDraft.link.trim()
      })
    );
    if (ok) {
      setEditing(null);
      resource.reload();
    }
  };

  const setStatus = async (id: string, status: "active" | "archived") => {
    const ok = await action.run(id, () => apiPatch(`/api/admin/announcements/${id}`, { status }));
    if (ok) resource.reload();
  };

  const remove = async (id: string) => {
    const ok = await action.run(id, () => apiDelete(`/api/admin/announcements/${id}`));
    if (ok) resource.reload();
  };

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h1 className="admin-title">Announcements</h1>
          <p className="admin-subtitle">
            Active announcements appear publicly on Home and are delivered as notifications to
            existing accounts. Links must be relative in-app paths.
          </p>
        </div>
        <button
          className="btn btn-primary btn-sm"
          type="button"
          onClick={() => setOpenForm((current) => !current)}
          aria-expanded={openForm}
        >
          <Plus size={15} />
          New announcement
        </button>
      </div>

      <AdminFeedback message={action.message} onDismiss={action.clearMessage} />
      {resource.error ? (
        <AdminFeedback message={{ text: resource.error, tone: "error" }} onDismiss={resource.reload} />
      ) : null}

      {openForm ? (
        <form className="admin-form" onSubmit={create}>
          <div>
            <label className="label" htmlFor="new-title">
              Title
            </label>
            <input
              id="new-title"
              className="input"
              value={draft.title}
              minLength={3}
              maxLength={120}
              required
              onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))}
            />
            <span className="field-hint">3–120 characters</span>
          </div>
          <div>
            <label className="label" htmlFor="new-body">
              Body
            </label>
            <textarea
              id="new-body"
              className="input input-area"
              rows={3}
              value={draft.body}
              minLength={3}
              maxLength={500}
              required
              onChange={(event) => setDraft((current) => ({ ...current, body: event.target.value }))}
            />
            <span className="field-hint">3–500 characters</span>
          </div>
          <div>
            <label className="label" htmlFor="new-link">
              Link (optional)
            </label>
            <input
              id="new-link"
              className="input"
              value={draft.link}
              maxLength={300}
              placeholder="/explore"
              onChange={(event) => setDraft((current) => ({ ...current, link: event.target.value }))}
            />
            <span className="field-hint">Relative path only, for example /explore</span>
          </div>
          <div className="admin-form-actions">
            <button className="btn btn-primary" type="submit" disabled={action.pending === "create"}>
              Publish and notify
            </button>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setOpenForm(false)}>
              <X size={15} />
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {!resource.ready ? (
        <div className="admin-loading" role="status">
          Loading announcements…
        </div>
      ) : items.length === 0 ? (
        <p className="admin-empty">No announcements yet.</p>
      ) : (
        <ul className="admin-list">
          {items.map((item) => (
            <li className="admin-list-row admin-announcement" key={item.id}>
              {editing === item.id ? (
                <div className="admin-form admin-form-inline">
                  <div>
                    <label className="label" htmlFor={`edit-title-${item.id}`}>
                      Title
                    </label>
                    <input
                      id={`edit-title-${item.id}`}
                      className="input"
                      value={editDraft.title}
                      minLength={3}
                      maxLength={120}
                      onChange={(event) =>
                        setEditDraft((current) => ({ ...current, title: event.target.value }))
                      }
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor={`edit-body-${item.id}`}>
                      Body
                    </label>
                    <textarea
                      id={`edit-body-${item.id}`}
                      className="input input-area"
                      rows={3}
                      value={editDraft.body}
                      minLength={3}
                      maxLength={500}
                      onChange={(event) =>
                        setEditDraft((current) => ({ ...current, body: event.target.value }))
                      }
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor={`edit-link-${item.id}`}>
                      Link
                    </label>
                    <input
                      id={`edit-link-${item.id}`}
                      className="input"
                      value={editDraft.link}
                      maxLength={300}
                      onChange={(event) =>
                        setEditDraft((current) => ({ ...current, link: event.target.value }))
                      }
                    />
                  </div>
                  <div className="admin-form-actions">
                    <button
                      className="btn btn-primary btn-sm"
                      type="button"
                      disabled={action.pending === item.id}
                      onClick={() => void saveEdit(item.id)}
                    >
                      Save changes
                    </button>
                    <button className="btn btn-ghost btn-sm" type="button" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <span className="admin-list-main">
                    <span className="admin-table-title">
                      {item.title}
                      <span className={`admin-pill ${item.status === "active" ? "admin-pill-ok" : ""}`}>
                        {item.status}
                      </span>
                    </span>
                    <span className="admin-list-body">{item.body}</span>
                    <span className="admin-list-meta">
                      {item.link ? <span>link {item.link}</span> : null}
                      {item.created_at ? (
                        <span>
                          created {formatTimestamp(item.created_at)} · {relativeTime(item.created_at)}
                        </span>
                      ) : null}
                      {item.updated_at && item.updated_at !== item.created_at ? (
                        <span>updated {relativeTime(item.updated_at)}</span>
                      ) : null}
                    </span>
                  </span>
                  <span className="admin-table-actions">
                    <button
                      className="btn btn-secondary btn-sm"
                      type="button"
                      disabled={action.pending === item.id}
                      onClick={() => startEdit(item)}
                    >
                      <Pencil size={15} />
                      Edit
                    </button>
                    {item.status === "active" ? (
                      <button
                        className="btn btn-secondary btn-sm"
                        type="button"
                        disabled={action.pending === item.id}
                        onClick={() => void setStatus(item.id, "archived")}
                      >
                        <Archive size={15} />
                        Archive
                      </button>
                    ) : (
                      <button
                        className="btn btn-secondary btn-sm"
                        type="button"
                        disabled={action.pending === item.id}
                        onClick={() => void setStatus(item.id, "active")}
                      >
                        <ArchiveRestore size={15} />
                        Reactivate
                      </button>
                    )}
                    <button
                      className="btn btn-danger btn-sm"
                      type="button"
                      disabled={action.pending === item.id}
                      onClick={() => void remove(item.id)}
                    >
                      <Trash2 size={15} />
                      Delete
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
