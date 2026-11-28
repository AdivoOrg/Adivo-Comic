"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ComicCard } from "@/components/ComicCard";
import { HeroCarousel } from "@/components/HeroCarousel";
import { SectionBlock } from "@/components/SectionBlock";
import { ErrorState } from "@/components/StateViews";
import { apiGet } from "@/lib/apiClient";
import { loadCache, peekCache, railScrollPositions } from "@/lib/clientCache";
import type { ApiListResponse, ComicCard as ComicCardModel } from "@/lib/types";

const SECTION_TTL_MS = 5 * 60 * 1000;

interface SectionData {
  ready: boolean;
  error: string | null;
  items: ComicCardModel[];
}

interface CatalogSectionProps {
  cacheKey: string;
  path: string;
  title: string;
  variant: "grid" | "rail";
  linkHref?: string;
  linkLabel?: string;
}

function CatalogSection({ cacheKey, path, title, variant, linkHref, linkLabel }: CatalogSectionProps) {
  const [data, setData] = useState<SectionData>(() => {
    const cached = peekCache<ApiListResponse<ComicCardModel>>(path, SECTION_TTL_MS);
    return cached
      ? { ready: true, error: null, items: cached.value.data }
      : { ready: false, error: null, items: [] };
  });
  const railRef = useRef<HTMLDivElement>(null);
  const [retryTick, bumpRetry] = useState(0);

  useLayoutEffect(() => {
    if (variant !== "rail" || !data.ready) return;
    const saved = railScrollPositions.get(cacheKey);
    if (saved && railRef.current) railRef.current.scrollLeft = saved;
  }, [variant, cacheKey, data.ready]);

  useEffect(() => {
    if (data.ready && !peekCache<ApiListResponse<ComicCardModel>>(path, SECTION_TTL_MS)?.stale) {
      return;
    }
    let cancelled = false;
    void loadCache(path, () => apiGet<ApiListResponse<ComicCardModel>>(path))
      .then((payload) => {
        if (!cancelled) setData({ ready: true, error: null, items: payload.data });
      })
      .catch((caught: Error) => {
        if (!cancelled) {
          setData((current) =>
            current.items.length > 0 ? current : { ready: true, error: caught.message, items: [] }
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [path, data.ready, retryTick]);

  const onRetry = useCallback(() => bumpRetry((current) => current + 1), []);

  return (
    <SectionBlock title={title} loading={!data.ready} variant={variant} linkHref={linkHref} linkLabel={linkLabel}>
      {data.error ? (
        <ErrorState message={data.error} onRetry={onRetry} />
      ) : data.items.length === 0 ? (
        <ErrorState message="Nothing to show right now." onRetry={onRetry} />
      ) : variant === "rail" ? (
        <div
          className="rail"
          ref={railRef}
          onScroll={(event) => {
            railScrollPositions.set(cacheKey, event.currentTarget.scrollLeft);
          }}
        >
          {data.items.map((comic) => (
            <ComicCard key={comic.id} comic={comic} rail />
          ))}
        </div>
      ) : (
        <div className="card-grid">
          {data.items.map((comic) => (
            <ComicCard key={comic.id} comic={comic} />
          ))}
        </div>
      )}
    </SectionBlock>
  );
}

function HeroSection() {
  const path = "/api/comics/featured?per_page=8";
  const [data, setData] = useState<SectionData>(() => {
    const cached = peekCache<ApiListResponse<ComicCardModel>>(path, SECTION_TTL_MS);
    return cached
      ? { ready: true, error: null, items: cached.value.data }
      : { ready: false, error: null, items: [] };
  });
  const [retryTick, bumpRetry] = useState(0);

  useEffect(() => {
    if (data.ready && !peekCache<ApiListResponse<ComicCardModel>>(path, SECTION_TTL_MS)?.stale) {
      return;
    }
    let cancelled = false;
    void loadCache(path, () => apiGet<ApiListResponse<ComicCardModel>>(path))
      .then((payload) => {
        if (!cancelled) setData({ ready: true, error: null, items: payload.data });
      })
      .catch((caught: Error) => {
        if (!cancelled) {
          setData((current) =>
            current.items.length > 0 ? current : { ready: true, error: caught.message, items: [] }
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [path, data.ready, retryTick]);

  if (!data.ready) {
    return (
      <div className="container hero-wrap">
        <div className="skeleton hero" aria-hidden="true" />
      </div>
    );
  }
  if (data.error || data.items.length === 0) {
    return (
      <ErrorState
        message={data.error ?? "Featured comics are unavailable right now."}
        onRetry={() => bumpRetry((current) => current + 1)}
      />
    );
  }
  return (
    <div className="container hero-wrap">
      <HeroCarousel items={data.items} />
    </div>
  );
}

export function HomeView() {
  return (
    <>
      <HeroSection />
      <CatalogSection
        cacheKey="trending"
        path="/api/comics/popular?period=trending&per_page=12"
        title="Trending Now"
        variant="rail"
      />
      <CatalogSection
        cacheKey="latest"
        path="/api/comics/latest?per_page=12"
        title="Latest Updates"
        variant="grid"
        linkHref="/explore"
        linkLabel="Browse catalog"
      />
      <CatalogSection
        cacheKey="action"
        path="/api/comics/catalog?sort=popularity&genre=action&per_page=10"
        title="Action Spotlight"
        variant="rail"
      />
      <CatalogSection
        cacheKey="fantasy"
        path="/api/comics/catalog?sort=popularity&genre=fantasy&per_page=10"
        title="Fantasy Spotlight"
        variant="rail"
      />
      <CatalogSection
        cacheKey="monthly"
        path="/api/comics/popular?period=monthly&per_page=12"
        title="Popular This Month"
        variant="grid"
      />
    </>
  );
}
