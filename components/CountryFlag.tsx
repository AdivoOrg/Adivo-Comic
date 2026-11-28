interface CountryFlagProps {
  kind: string;
}

export function hasCountryFlag(kind: string): boolean {
  return kind === "manga" || kind === "manhwa" || kind === "manhua";
}

export function CountryFlag({ kind }: CountryFlagProps) {
  if (kind === "manhwa") {
    return (
      <svg
        className="flag-svg"
        viewBox="0 0 20 14"
        role="img"
        aria-label="South Korea"
      >
        <rect width="20" height="14" fill="#ffffff" />
        <circle cx="10" cy="7" r="3.4" fill="#cd2e3a" />
        <path d="M6.6 7a3.4 3.4 0 0 0 6.8 0 1.7 1.7 0 0 0-3.4 0 1.7 1.7 0 0 1-3.4 0z" fill="#0047a0" />
        <g stroke="#1a1a1a" strokeWidth="0.8">
          <path d="M3 3.2l2.4-1.6M3.6 4.4L6 2.8M4.2 5.6L6.6 4" />
          <path d="M14 10l2.4-1.6M14.6 11.2l2.4-1.6M15.2 12.4l2.4-1.6" />
        </g>
      </svg>
    );
  }
  if (kind === "manhua") {
    return (
      <svg className="flag-svg" viewBox="0 0 20 14" role="img" aria-label="China">
        <rect width="20" height="14" fill="#de2910" />
        <path
          d="M4 2.4l.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2L1.1 4.5l2-.3z"
          fill="#ffde00"
        />
        <g fill="#ffde00">
          <circle cx="8" cy="2.2" r="0.7" />
          <circle cx="9.4" cy="3.8" r="0.7" />
          <circle cx="9.4" cy="6" r="0.7" />
          <circle cx="8" cy="7.6" r="0.7" />
        </g>
      </svg>
    );
  }
  if (kind === "manga") {
    return (
      <svg className="flag-svg" viewBox="0 0 20 14" role="img" aria-label="Japan">
        <rect width="20" height="14" fill="#ffffff" />
        <circle cx="10" cy="7" r="4" fill="#bc002d" />
      </svg>
    );
  }
  return null;
}
