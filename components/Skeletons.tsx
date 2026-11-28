interface SkeletonCardProps {
  rail?: boolean;
}

export function SkeletonCard({ rail }: SkeletonCardProps) {
  return (
    <div className="comic-card" aria-hidden="true">
      <div className="skeleton skeleton-card-cover" />
      <div className="skeleton skeleton-line" style={{ width: rail ? "80%" : "70%" }} />
      <div className="skeleton skeleton-line" style={{ width: "40%" }} />
    </div>
  );
}

export function SkeletonGrid({ count = 10 }: { count?: number }) {
  return (
    <div className="card-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <SkeletonCard key={index} />
      ))}
    </div>
  );
}

export function SkeletonRail({ count = 8 }: { count?: number }) {
  return (
    <div className="rail" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <SkeletonCard key={index} rail />
      ))}
    </div>
  );
}

export function SkeletonSection({ variant = "grid" }: { variant?: "grid" | "rail" }) {
  return (
    <section className="section container">
      <div className="skeleton skeleton-title" aria-hidden="true" />
      {variant === "rail" ? <SkeletonRail /> : <SkeletonGrid />}
    </section>
  );
}
