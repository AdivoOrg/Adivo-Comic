"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from "lucide-react";
import { apiGet, apiPut } from "@/lib/apiClient";
import { loadCache } from "@/lib/clientCache";
import { AdminFeedback, useAdminAction, useAdminResource } from "@/lib/useAdminResource";
import type { ComicDetail, CurationItem } from "@/lib/types";

const MAX_ITEMS = 12;
const DETAIL_TTL_MS = 10 * 60 * 1000;

interface Preview {
  id: string;
  title: string | null;
  poster: string | null;
  error: string | null;
}

export function AdminCurationView() {
  const resource = useAdminResource<CurationItem[]>("/api/admin/curation", () =>
    apiGet<{ data: CurationItem[] }>("/api/admin/curation").then((payload) => payload.data)
  );
  const action = useAdminAction();
  const [draft, setDraft] = useState<CurationItem[] | null>(null);
  const [comicId, setComicId] = useState("");
  const [previews, setPreviews] = useState<Record<string, Preview>>({});

  const items = useMemo<CurationItem[]>(() => draft ?? resource.data ?? [], [draft, resource.data]);

  const resolvePreview = useCallback((id: string) => {
    const path = `/api/comics/${id}`;
    void loadCache<{ data: ComicDetail }>(path, () => apiGet<{ data: ComicDetail }>(path))
      .then((payload) => {
        setPreviews((current) => ({
          ...current,
          [id]: { id, title: payload.data.title, poster: payload.data.poster ?? null, error: null }
        }));
      })
      .catch((caught: Error) => {
        setPreviews((current) => ({
          ...current,
          [id]: { id, title: null, poster: null, error: caught.message }
        }));
      });
  }, []);

  useEffect(() => {
    for (const item of items) {
      if (!previews[item.comic_id]) resolvePreview(item.comic_id);
    }
  }, [items, previews, resolvePreview]);

  const startDraft = useCallback(
    (next: CurationItem[]) => setDraft(next.map((item, index) => ({ ...item, position: index }))),
    []
  );

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    const id = comicId.trim();
    if (!id) return;
    if (items.some((item) => item.comic_id === id)) {
      void action.run("duplicate", async () => {
        throw new Error("That title is already curated.");
      });
      return;
    }
    if (items.length >= MAX_ITEMS) {
      void action.run("limit", async () => {
        throw new Error(`At most ${MAX_ITEMS} titles can be curated.`);
      });
      return;
    }
    startDraft([...items, { comic_id: id, position: items.length, added_at: Date.now() }]);
    resolvePreview(id);
    setComicId("");
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    startDraft(next);
  };

  const removeAt = (index: number) => {
    startDraft(items.filter((_, position) => position !== index));
  };

  const save = async () => {
    const ok = await action.run("save", () =>
      apiPut("/api/admin/curation", { items: items.map((item) => ({ comic_id: item.comic_id })) })
    );
    if (ok) {
      setDraft(null);
      resource.reload();
    }
  };

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h1 className="admin-title">Home curation</h1>
          <p className="admin-subtitle">
            Choose which titles lead the Home carousel. Curation only reorders local presentation —
            the upstream OmnifyLabs catalog is never edited.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {draft ? (
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setDraft(null)}>
              Discard
            </button>
          ) : null}
          <button
            className="btn btn-primary btn-sm"
            type="button"
            disabled={!draft || action.pending === "save"}
            onClick={() => void save()}
          >
            <Save size={15} />
            {draft ? "Save order" : "Saved"}
          </button>
        </div>
      </div>

      <form className="admin-search" onSubmit={add}>
        <Plus size={16} />
        <input
          className="input"
          value={comicId}
          onChange={(event) => setComicId(event.target.value)}
          placeholder="Comic id, for example 5r8qz"
          aria-label="Comic id to curate"
          maxLength={64}
        />
        <button className="btn btn-secondary btn-sm" type="submit" disabled={items.length >= MAX_ITEMS}>
          Add title
        </button>
      </form>

      <AdminFeedback message={action.message} onDismiss={action.clearMessage} />
      {resource.error ? (
        <AdminFeedback message={{ text: resource.error, tone: "error" }} onDismiss={resource.reload} />
      ) : null}

      {!resource.ready && !draft ? (
        <div className="admin-loading" role="status">
          Loading curation…
        </div>
      ) : items.length === 0 ? (
        <p className="admin-empty">
          Nothing curated yet. Home falls back to the upstream featured order.
        </p>
      ) : (
        <ul className="admin-curation">
          {items.map((item, index) => {
            const preview = previews[item.comic_id];
            return (
              <li className="admin-curation-row" key={item.comic_id}>
                <span className="admin-curation-position">{index + 1}</span>
                {preview?.poster ? (
                  <span className="admin-curation-poster">
                    <Image
                      src={preview.poster}
                      alt=""
                      fill
                      sizes="40px"
                      referrerPolicy="no-referrer"
                      unoptimized
                    />
                  </span>
                ) : (
                  <span className="admin-curation-poster admin-curation-poster-empty" />
                )}
                <span className="admin-list-main">
                  <span className="admin-table-title">{preview?.title ?? item.comic_id}</span>
                  <span className="admin-list-meta">
                    <span className="admin-mono">{item.comic_id}</span>
                    {preview?.error ? <span>preview unavailable</span> : null}
                  </span>
                </span>
                <span className="admin-table-actions">
                  <button
                    className="icon-btn icon-btn-plain"
                    type="button"
                    aria-label={`Move ${item.comic_id} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    className="icon-btn icon-btn-plain"
                    type="button"
                    aria-label={`Move ${item.comic_id} down`}
                    disabled={index === items.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown size={16} />
                  </button>
                  <button
                    className="icon-btn icon-btn-plain"
                    type="button"
                    aria-label={`Remove ${item.comic_id}`}
                    onClick={() => removeAt(index)}
                  >
                    <Trash2 size={16} />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="admin-list-meta">
        {items.length} / {MAX_ITEMS} slots used · changes apply to Home immediately after saving
      </p>
    </section>
  );
}
