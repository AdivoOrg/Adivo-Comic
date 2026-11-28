import Link from "next/link";
import { SkeletonGrid, SkeletonRail } from "@/components/Skeletons";

interface SectionBlockProps {
  title: string;
  loading: boolean;
  variant: "grid" | "rail";
  linkHref?: string;
  linkLabel?: string;
  children: React.ReactNode;
}

export function SectionBlock({ title, loading, variant, linkHref, linkLabel, children }: SectionBlockProps) {
  if (loading) {
    return (
      <section className="section container">
        <div className="skeleton skeleton-title" aria-hidden="true" />
        {variant === "rail" ? <SkeletonRail /> : <SkeletonGrid />}
      </section>
    );
  }
  return (
    <section className="section container">
      <div className="section-head">
        <h2 className="section-title">{title}</h2>
        {linkHref ? (
          <Link className="section-link" href={linkHref}>
            {linkLabel ?? "View all"}
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}
