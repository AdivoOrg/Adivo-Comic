"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CountryFlag, hasCountryFlag } from "@/components/CountryFlag";
import { chapterLabel } from "@/lib/format";
import { heroPalette, type HeroPalette } from "@/lib/palette";
import type { ComicCard } from "@/lib/types";

const AUTO_ADVANCE_MS = 6500;
const DRAG_THRESHOLD = 48;

interface HeroCarouselProps {
  items: ComicCard[];
}

export function HeroCarousel({ items }: HeroCarouselProps) {
  const [index, setIndex] = useState(0);
  const [paletteState, setPaletteState] = useState<{ poster: string | null; palette: HeroPalette | null }>({
    poster: null,
    palette: null
  });
  const [paused, setPaused] = useState(false);
  const dragX = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const regionRef = useRef<HTMLDivElement>(null);

  const count = items.length;
  const active = count > 0 ? items[index % count] : null;

  const goTo = useCallback(
    (next: number) => {
      if (count === 0) return;
      setIndex(((next % count) + count) % count);
    },
    [count]
  );

  useEffect(() => {
    const poster = active?.poster ?? null;
    if (!poster) return;
    let cancelled = false;
    void heroPalette(`/_next/image?url=${encodeURIComponent(poster)}&w=256&q=60`).then((next) => {
      if (!cancelled) setPaletteState({ poster, palette: next });
    });
    return () => {
      cancelled = true;
    };
  }, [active?.poster]);

  const palette = paletteState.poster === (active?.poster ?? null) ? paletteState.palette : null;

  useEffect(() => {
    if (count < 2 || paused) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    const timer = setInterval(() => setIndex((current) => (current + 1) % count), AUTO_ADVANCE_MS);
    return () => clearInterval(timer);
  }, [count, paused, index]);

  const gradient = useMemo(() => {
    if (!palette) {
      return "linear-gradient(180deg, rgba(75,63,134,0.72) 0%, rgba(23,22,28,0.92) 64%, var(--bg) 100%)";
    }
    return `linear-gradient(180deg, ${palette.from}b8 0%, ${palette.to}f0 64%, var(--bg) 100%)`;
  }, [palette]);

  if (!active) return null;

  const layerKey = index % 2;

  return (
    <div
      ref={regionRef}
      className="hero"
      role="region"
      aria-roledescription="carousel"
      aria-label="Featured comics"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          goTo(index + 1);
        }
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          goTo(index - 1);
        }
      }}
      onPointerDown={(event) => {
        dragX.current = event.clientX;
        setPaused(true);
      }}
      onPointerUp={(event) => {
        if (dragX.current !== null) {
          const delta = event.clientX - dragX.current;
          if (delta <= -DRAG_THRESHOLD) {
            suppressClick.current = true;
            goTo(index + 1);
          }
          if (delta >= DRAG_THRESHOLD) {
            suppressClick.current = true;
            goTo(index - 1);
          }
        }
        dragX.current = null;
        setPaused(false);
      }}
      onClickCapture={(event) => {
        if (suppressClick.current) {
          suppressClick.current = false;
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onPointerLeave={() => {
        dragX.current = null;
        setPaused(false);
      }}
      onPointerEnter={() => setPaused(true)}
      style={{ touchAction: "pan-y" }}
    >
      <div key={layerKey} className="hero-layer">
        <div className="hero-media">
          {active.poster ? (
            <Image
                src={active.poster}
                alt=""
                fill
                priority={index === 0}
                fetchPriority={index === 0 ? "high" : undefined}
                sizes="(max-width: 1080px) 92vw, 995px"
                draggable={false}
              />
          ) : null}
        </div>
        <div className="hero-gradient" style={{ background: gradient }} />
        <div className="hero-content">
          <Link className="hero-card" href={`/comic/${active.id}`} aria-label={active.title} draggable={false}>
            <div className="hero-poster">
              {active.poster ? <Image src={active.poster} alt="" fill sizes="150px" draggable={false} /> : null}
            </div>
            <h2 className="hero-title">{active.title}</h2>
            <p className="hero-meta">
              {hasCountryFlag(active.kind) ? (
                <span style={{ position: "relative", width: 20, height: 14, display: "inline-block" }}>
                  <CountryFlag kind={active.kind} />
                </span>
              ) : null}
              {active.status ? (
                <span>{active.status.charAt(0).toUpperCase() + active.status.slice(1)}</span>
              ) : null}
              {active.rating > 0 ? <span>★ {active.rating.toFixed(1)}</span> : null}
              {active.latest_chapter != null ? (
                <span>{chapterLabel(active.latest_chapter, "")}</span>
              ) : null}
            </p>
            {active.synopsis ? <p className="hero-synopsis">{active.synopsis}</p> : null}
          </Link>
        </div>
      </div>
    </div>
  );
}
