"use client";

import { useEffect, useRef } from "react";
import type { NameSlug } from "@/lib/types";

export interface CatalogFilterValue {
  types: string[];
  genres: string[];
  status: string | null;
}

interface FiltersPanelProps {
  open: boolean;
  genres: NameSlug[];
  genresLoading: boolean;
  value: CatalogFilterValue;
  onChange: (next: CatalogFilterValue) => void;
  onClose: () => void;
}

const TYPE_OPTIONS = [
  { value: "manga", label: "Manga" },
  { value: "manhwa", label: "Manhwa" },
  { value: "manhua", label: "Manhua" }
];

const STATUS_OPTIONS = [
  { value: "ongoing", label: "Ongoing" },
  { value: "completed", label: "Completed" },
  { value: "hiatus", label: "Hiatus" }
];

export function FiltersPanel({ open, genres, genresLoading, value, onChange, onClose }: FiltersPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    panelRef.current?.focus();
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const toggleType = (type: string) => {
    const types = value.types.includes(type)
      ? value.types.filter((entry) => entry !== type)
      : [...value.types, type];
    onChange({ ...value, types });
  };

  const toggleGenre = (slug: string) => {
    const nextGenres = value.genres.includes(slug)
      ? value.genres.filter((entry) => entry !== slug)
      : [...value.genres, slug];
    onChange({ ...value, genres: nextGenres });
  };

  const activeCount = value.types.length + value.genres.length + (value.status ? 1 : 0);

  return (
    <div className="sheet-scrim" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Catalog filters" ref={panelRef} tabIndex={-1}>
        <div className="sheet-head">
          <h2 className="sheet-title">Filters</h2>
          <button className="btn btn-ghost btn-sm" type="button" onClick={onClose}>
            Done
          </button>
        </div>
        <div className="sheet-body">
          <section>
            <h3 className="sheet-label">Type</h3>
            <div className="chip-row">
              {TYPE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="chip"
                  data-active={value.types.includes(option.value)}
                  aria-pressed={value.types.includes(option.value)}
                  onClick={() => toggleType(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </section>
          <section>
            <h3 className="sheet-label">Status</h3>
            <div className="chip-row">
              <button
                type="button"
                className="chip"
                data-active={value.status === null}
                aria-pressed={value.status === null}
                onClick={() => onChange({ ...value, status: null })}
              >
                Any
              </button>
              {STATUS_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="chip"
                  data-active={value.status === option.value}
                  aria-pressed={value.status === option.value}
                  onClick={() => onChange({ ...value, status: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </section>
          <section>
            <h3 className="sheet-label">Genres</h3>
            {genresLoading ? (
              <div className="chip-row">
                {Array.from({ length: 12 }, (_, index) => (
                  <span key={index} className="skeleton" style={{ width: 76, height: 30, borderRadius: 999 }} />
                ))}
              </div>
            ) : (
              <div className="chip-row chip-row-scroll">
                {genres.map((genre) => (
                  <button
                    key={genre.slug}
                    type="button"
                    className="chip"
                    data-active={value.genres.includes(genre.slug)}
                    aria-pressed={value.genres.includes(genre.slug)}
                    onClick={() => toggleGenre(genre.slug)}
                  >
                    {genre.name}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
        <div className="sheet-foot">
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            disabled={activeCount === 0}
            onClick={() => onChange({ types: [], genres: [], status: null })}
          >
            Clear all
          </button>
          <button className="btn btn-primary btn-sm" type="button" onClick={onClose}>
            Show results
          </button>
        </div>
      </div>
    </div>
  );
}
