import Link from "next/link";
import Image from "next/image";
import { CountryFlag, hasCountryFlag } from "@/components/CountryFlag";
import type { ComicCard as ComicCardModel } from "@/lib/types";

interface ComicCardProps {
  comic: ComicCardModel;
  rail?: boolean;
}

export function ComicCard({ comic, rail }: ComicCardProps) {
  return (
    <Link className="comic-card" href={`/comic/${comic.id}`} aria-label={comic.title}>
      <div className="comic-card-cover">
        {comic.poster ? (
          <Image
            src={comic.poster}
            alt=""
            fill
            sizes={rail ? "(max-width: 640px) 24vw, 170px" : "(max-width: 640px) 30vw, (max-width: 1024px) 22vw, 18vw"}
            loading="lazy"
            decoding="async"
          />
        ) : null}
        {hasCountryFlag(comic.kind) ? (
          <span className="comic-card-flag-slot">
            <CountryFlag kind={comic.kind} />
          </span>
        ) : null}
      </div>
      <p className="comic-card-title">{comic.title}</p>
      <p className="comic-card-meta">
        {comic.latest_chapter != null ? `Ch. ${comic.latest_chapter}` : comic.status ?? ""}
      </p>
    </Link>
  );
}
