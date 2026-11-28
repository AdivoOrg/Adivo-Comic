"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Search, X } from "lucide-react";
import { apiGet } from "@/lib/apiClient";
import { CountryFlag, hasCountryFlag } from "@/components/CountryFlag";
import type { ApiListResponse, ComicCard as ComicCardModel } from "@/lib/types";

export interface PickedComic {
  id: string;
  title: string;
  poster: string;
  kind: string | null;
}

interface ComicPickerProps {
  fieldId: string;
  label: string;
  hint: string;
  value: PickedComic | null;
  onPick: (comic: PickedComic | null) => void;
}

export function ComicPicker({ fieldId, label, hint, value, onPick }: ComicPickerProps) {
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [results, setResults] = useState<ComicCardModel[]>([]);
  const [resultKey, setResultKey] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const scopeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term.trim()), 350);
    return () => clearTimeout(timer);
  }, [term]);

  useEffect(() => {
    const handler = (event: PointerEvent) => {
      if (scopeRef.current && !scopeRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", handler);
    return () => document.removeEventListener("pointerdown", handler);
  }, []);

  useEffect(() => {
    if (debounced.length < 2) return;
    let cancelled = false;
    apiGet<ApiListResponse<ComicCardModel>>(
      `/api/comics/suggest?q=${encodeURIComponent(debounced)}&limit=6`
    )
      .then((payload) => {
        if (cancelled) return;
        setResults(payload.data);
        setResultKey(debounced);
      })
      .catch(() => {
        if (cancelled) return;
        setResults([]);
        setResultKey(debounced);
      });
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  const showResults = open && debounced.length >= 2 && resultKey === debounced && results.length > 0;

  const choose = (comic: ComicCardModel) => {
    onPick({
      id: comic.id,
      title: comic.title,
      poster: comic.poster ?? "",
      kind: comic.kind ?? null
    });
    setTerm("");
    setDebounced("");
    setActive(-1);
    setOpen(false);
  };

  if (value) {
    return (
      <div className="picker-chip">
        <span className="picker-thumb">
          {value.poster ? <Image src={value.poster} alt="" fill sizes="44px" /> : null}
        </span>
        <span className="picker-text">
          <span className="picker-label">{label}</span>
          <span className="picker-title">{value.title}</span>
        </span>
        <button
          type="button"
          className="icon-btn icon-btn-plain"
          aria-label={`Remove ${value.title}`}
          onClick={() => onPick(null)}
        >
          <X size={16} />
        </button>
      </div>
    );
  }

  return (
    <div className="picker" ref={scopeRef}>
      <label className="label" htmlFor={fieldId}>
        {label}
      </label>
      <div className="picker-field">
        <Search size={16} aria-hidden="true" />
        <input
          id={fieldId}
          className="input"
          value={term}
          placeholder="Search the Adivo catalog"
          autoComplete="off"
          role="combobox"
          aria-expanded={showResults}
          aria-controls={`${fieldId}-results`}
          aria-autocomplete="list"
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setTerm(event.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={(event) => {
            if (!showResults) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((current) => Math.min(current + 1, results.length - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((current) => Math.max(current - 1, -1));
            } else if (event.key === "Enter" && active >= 0) {
              event.preventDefault();
              choose(results[active]);
            } else if (event.key === "Escape") {
              setOpen(false);
            }
          }}
        />
      </div>
      <span className="field-hint">{hint}</span>
      {showResults ? (
        <div className="suggest-pop" id={`${fieldId}-results`} role="listbox" aria-label={label}>
          {results.map((comic, index) => (
            <button
              key={comic.id}
              type="button"
              role="option"
              aria-selected={index === active}
              data-active={index === active}
              className="suggest-item"
              onPointerEnter={() => setActive(index)}
              onClick={() => choose(comic)}
            >
              <span className="suggest-thumb">
                {comic.poster ? <Image src={comic.poster} alt="" fill sizes="40px" /> : null}
              </span>
              <span className="suggest-title">{comic.title}</span>
              {hasCountryFlag(comic.kind) ? (
                <span className="suggest-flag">
                  <CountryFlag kind={comic.kind} />
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
