"use client";

import { Search } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CountryFlag, hasCountryFlag } from "@/components/CountryFlag";
import { ComicCard } from "@/components/ComicCard";
import { SkeletonGrid } from "@/components/Skeletons";
import { ErrorState, StateView } from "@/components/StateViews";
import { apiGet } from "@/lib/apiClient";
import type { ApiListResponse, ComicCard as ComicCardModel } from "@/lib/types";

interface SearchResult {
  key: string;
  error: string | null;
  items: ComicCardModel[];
  total: number | null;
}

export function SearchView() {
  const router = useRouter();
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [result, setResult] = useState<SearchResult>({ key: "", error: null, items: [], total: null });
  const [suggestions, setSuggestions] = useState<ComicCardModel[]>([]);
  const [suggestKey, setSuggestKey] = useState("");
  const [open, setOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const scopeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term.trim()), 350);
    return () => clearTimeout(timer);
  }, [term]);

  useEffect(() => {
    if (debounced.length < 2) return;
    let cancelled = false;
    apiGet<ApiListResponse<ComicCardModel>>(`/api/comics/search?q=${encodeURIComponent(debounced)}&per_page=24`)
      .then((payload) => {
        if (cancelled) return;
        setResult({ key: debounced, error: null, items: payload.data, total: payload.pagination?.total_items ?? null });
      })
      .catch((caught: Error) => {
        if (cancelled) return;
        setResult({ key: debounced, error: caught.message, items: [], total: null });
      });
    apiGet<ApiListResponse<ComicCardModel>>(`/api/comics/suggest?q=${encodeURIComponent(debounced)}&limit=6`)
      .then((payload) => {
        if (cancelled) return;
        setSuggestions(payload.data);
        setSuggestKey(debounced);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!scopeRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const idle = debounced.length < 2;
  const loading = !idle && result.key !== debounced;
  const suggestReady = suggestKey === debounced && suggestions.length > 0;
  const showSuggestions = open && !idle && suggestReady;

  const choose = (comic: ComicCardModel) => {
    setOpen(false);
    setActiveSuggestion(-1);
    router.push(`/comic/${comic.id}`);
  };

  return (
    <div className="container">
      <div className="page-head">
        <h1 className="page-title">Search</h1>
        <p className="page-subtitle">Find comics by title or alternative name.</p>
      </div>
      <div style={{ padding: "14px 0 4px", position: "relative" }} ref={scopeRef}>
        <label className="sr-only" htmlFor="search-input">
          Search comics
        </label>
        <div style={{ position: "relative" }}>
          <input
            id="search-input"
            className="input"
            style={{ paddingLeft: 42 }}
            placeholder="Search manga, manhwa, manhua"
            value={term}
            role="combobox"
            aria-expanded={showSuggestions}
            aria-controls="search-suggestions"
            aria-autocomplete="list"
            onFocus={() => setOpen(true)}
            onChange={(event) => {
              setTerm(event.target.value);
              setOpen(true);
              setActiveSuggestion(-1);
            }}
            onKeyDown={(event) => {
              if (!showSuggestions) return;
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveSuggestion((current) => Math.min(current + 1, suggestions.length - 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveSuggestion((current) => Math.max(current - 1, -1));
              } else if (event.key === "Enter" && activeSuggestion >= 0) {
                event.preventDefault();
                choose(suggestions[activeSuggestion]);
              } else if (event.key === "Escape") {
                setOpen(false);
              }
            }}
            autoComplete="off"
          />
          <Search
            size={18}
            style={{ position: "absolute", left: 14, top: 12, color: "var(--text-faint)" }}
            aria-hidden="true"
          />
        </div>
        {showSuggestions ? (
          <div className="suggest-pop" id="search-suggestions" role="listbox" aria-label="Search suggestions">
            {suggestions.map((comic, index) => (
              <button
                key={comic.id}
                type="button"
                role="option"
                aria-selected={index === activeSuggestion}
                data-active={index === activeSuggestion}
                className="suggest-item"
                onClick={() => choose(comic)}
                onPointerEnter={() => setActiveSuggestion(index)}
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
      <section className="section" style={{ paddingTop: 16 }}>
        {idle ? (
          <StateView title="Search the catalog" message="Type at least two characters to start searching." />
        ) : loading ? (
          <SkeletonGrid count={6} />
        ) : result.error ? (
          <ErrorState message={result.error} />
        ) : result.items.length === 0 ? (
          <StateView
            title="No results"
            message={`Nothing matched "${debounced}". Check the spelling or try another title.`}
          />
        ) : (
          <>
            <p className="explore-count" style={{ margin: "0 0 12px" }}>
              {result.total !== null ? `${result.total.toLocaleString("en-US")} results for` : "Results for"} “{debounced}”
            </p>
            <div className="card-grid">
              {result.items.map((comic) => (
                <ComicCard key={comic.id} comic={comic} />
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
