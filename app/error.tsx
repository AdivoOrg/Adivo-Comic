"use client";

export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="container">
      <div className="state-view" style={{ paddingTop: 96 }}>
        <h3>Something went wrong</h3>
        <p>{error.message || "An unexpected error occurred."}</p>
        <button className="btn btn-secondary btn-sm" type="button" onClick={reset}>
          Try again
        </button>
      </div>
    </div>
  );
}
