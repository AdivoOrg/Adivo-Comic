"use client";

import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { ComicCard } from "@/components/ComicCard";
import { FiltersPanel, type CatalogFilterValue } from "@/components/FiltersPanel";
import { SkeletonGrid } from "@/components/Skeletons";
import { ErrorState, StateView } from "@/components/StateViews";
import { apiGet } from "@/lib/apiClient";
import { loadCache, peekCache } from "@/lib/clientCache";
import type { ApiListResponse, CatalogFilters, ComicCard as ComicCardModel } from "@/lib/types";

const PAGE_SIZE = 24;
const FILTERS_TTL_MS = 60 * 60 * 1000;
const FILTERS_PATH = "/api/comics/filters";

const SORT_OPTIONS = [
  { value: "latest", label: "Latest Updates" },
  { value: "popularity", label: "Popular" },
  { value: "rating", label: "Top Rated" },
  { value: "new_manga", label: "New Releases" },
  { value: "title", label: "Title A-Z" }
];

interface CatalogResult {
  key: string;
  error: string | null;
  items: ComicCardModel[];
  total: number | null;
  hasNext: boolean;
}

function ExploreContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const sort = SORT_OPTIONS.some((option) => option.value === searchParams.get("sort"))
    ? (searchParams.get("sort") as string)
    : "latest";
  const types = useMemo(() => (searchParams.get("types") ?? "").split(",").filter(Boolean), [searchParams]);
  const genres = useMemo(() => (searchParams.get("genres") ?? "").split(",").filter(Boolean), [searchParams]);
  const status = searchParams.get("status");

  const filterValue: CatalogFilterValue = { types, genres, status };
  const [panelOpen, setPanelOpen] = useState(false);
  const [filtersOptions, setFiltersOptions] = useState<CatalogFilters | null>(() => {
    const cached = peekCache<{ data: CatalogFilters }>(FILTERS_PATH, FILTERS_TTL_MS);
    return cached ? cached.value.data : null;
  });
  const [result, setResult] = useState<CatalogResult>({ key: "", error: null, items: [], total: null, hasNext: false });

  const requestPath = useMemo(() => {
    const params = new URLSearchParams();
    params.set("sort", sort);
    if (types.length > 0) params.set("types", types.join(","));
    if (genres.length > 0) params.set("genres", genres.join(","));
    if (status) params.set("status", status);
    params.set("page", String(page));
    params.set("per_page", String(PAGE_SIZE));
    return `/api/comics/catalog?${params.toString()}`;
  }, [sort, types, genres, status, page]);

  useEffect(() => {
    if (filtersOptions) return;
    let cancelled = false;
    void loadCache(FILTERS_PATH, () => apiGet<{ data: CatalogFilters }>(FILTERS_PATH)).then((payload) => {
      if (!cancelled) setFiltersOptions(payload.data);
    });
    return () => {
      cancelled = true;
    };
  }, [filtersOptions]);

  useEffect(() => {
    let cancelled = false;
    apiGet<ApiListResponse<ComicCardModel>>(requestPath)
      .then((payload) => {
        if (cancelled) return;
        setResult({
          key: requestPath,
          error: null,
          items: payload.data,
          total: payload.pagination?.total_items ?? null,
          hasNext: payload.pagination?.has_next_page ?? false
        });
      })
      .catch((caught: Error) => {
        if (cancelled) return;
        setResult({ key: requestPath, error: caught.message, items: [], total: null, hasNext: false });
      });
    return () => {
      cancelled = true;
    };
  }, [requestPath]);

  const updateParams = useCallback(
    (next: Partial<{ page: number; sort: string; types: string; genres: string; status: string }>, resetPage: boolean) => {
      const params = new URLSearchParams(searchParams.toString());
      if (resetPage) params.delete("page");
      if (next.page !== undefined) params.set("page", String(next.page));
      if (next.sort !== undefined) {
        if (next.sort === "latest") params.delete("sort");
        else params.set("sort", next.sort);
      }
      if (next.types !== undefined) {
        if (next.types === "") params.delete("types");
        else params.set("types", next.types);
      }
      if (next.genres !== undefined) {
        if (next.genres === "") params.delete("genres");
        else params.set("genres", next.genres);
      }
      if (next.status !== undefined) {
        if (next.status === "") params.delete("status");
        else params.set("status", next.status);
      }
      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams]
  );

  const onFilterChange = useCallback(
    (next: CatalogFilterValue) => {
      updateParams(
        {
          types: next.types.join(","),
          genres: next.genres.join(","),
          status: next.status ?? ""
        },
        true
      );
    },
    [updateParams]
  );

  const loading = result.key !== requestPath;
  const activeCount = types.length + genres.length + (status ? 1 : 0);

  return (
    <div className="container">
      <div className="page-head">
        <h1 className="page-title">Explore</h1>
        <p className="page-subtitle">Browse manga, manhwa, and manhua across the catalog.</p>
      </div>
      <div className="explore-toolbar">
        <button className="btn btn-secondary btn-sm" type="button" aria-expanded={panelOpen} onClick={() => setPanelOpen(true)}>
          <SlidersHorizontal size={15} />
          Filters
          {activeCount > 0 ? <span className="count-badge">{activeCount}</span> : null}
        </button>
        <label className="sr-only" htmlFor="explore-sort">
          Sort catalog
        </label>
        <select
          id="explore-sort"
          className="select"
          value={sort}
          onChange={(event) => updateParams({ sort: event.target.value }, true)}
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {result.total !== null && !loading ? (
          <span className="explore-count">{result.total.toLocaleString("en-US")} titles</span>
        ) : null}
      </div>
      <section className="section" style={{ paddingTop: 8 }}>
        {loading ? (
          <SkeletonGrid count={PAGE_SIZE / 2} />
        ) : result.error ? (
          <ErrorState message={result.error} onRetry={() => updateParams({ page }, false)} />
        ) : result.items.length === 0 ? (
          <StateView
            title="No titles match"
            message="Try removing some filters or choosing a different sorting."
            action={
              activeCount > 0 ? (
                <button className="btn btn-secondary btn-sm" type="button" onClick={() => onFilterChange({ types: [], genres: [], status: null })}>
                  Clear filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="card-grid">
              {result.items.map((comic) => (
                <ComicCard key={comic.id} comic={comic} />
              ))}
            </div>
            <div className="pagination-row">
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                disabled={page <= 1}
                onClick={() => updateParams({ page: Math.max(1, page - 1) }, false)}
              >
                <ChevronLeft size={16} />
                Previous
              </button>
              <span className="reader-progress">Page {page}</span>
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                disabled={!result.hasNext}
                onClick={() => updateParams({ page: page + 1 }, false)}
              >
                Next
                <ChevronRight size={16} />
              </button>
            </div>
          </>
        )}
      </section>
      <FiltersPanel
        open={panelOpen}
        genres={filtersOptions?.genres ?? []}
        genresLoading={!filtersOptions}
        value={filterValue}
        onChange={onFilterChange}
        onClose={() => setPanelOpen(false)}
      />
    </div>
  );
}

export function ExploreView() {
  return (
    <Suspense fallback={<div className="container"><SkeletonGrid count={12} /></div>}>
      <ExploreContent />
    </Suspense>
  );
}
