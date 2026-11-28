const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];

export function formatFullDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

export function chapterLabel(number: number | null, title: string): string {
  if (title && title.trim().length > 0) return title.trim();
  if (number === null || Number.isNaN(number)) return "Special Chapter";
  const rounded = Math.round(number * 100) / 100;
  return `Chapter ${rounded}`;
}

export function languageName(code: string): string {
  if (code === "en") return "English";
  if (code === "id") return "Indonesia";
  return code.toUpperCase();
}

export function compactCount(value: number | null | undefined): string {
  if (!value || value <= 0) return "0";
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

const RELATIVE_UNITS: [number, string][] = [
  [60_000, "minute"],
  [3_600_000, "hour"],
  [86_400_000, "day"],
  [604_800_000, "week"]
];

export function relativeTime(timestamp: number | null | undefined): string {
  if (!timestamp) return "";
  const diff = Date.now() - timestamp;
  if (diff < 45_000) return "Just now";
  for (let index = 0; index < RELATIVE_UNITS.length; index += 1) {
    const [limit, unit] = RELATIVE_UNITS[index];
    const next = RELATIVE_UNITS[index + 1];
    if (!next || diff < next[0]) {
      const amount = Math.max(1, Math.round(diff / limit));
      return `${amount} ${unit}${amount === 1 ? "" : "s"} ago`;
    }
  }
  const weeks = Math.round(diff / 604_800_000);
  return `${weeks} week${weeks === 1 ? "" : "s"} ago`;
}

export function formatTimestamp(timestamp: number | null | undefined): string {
  if (!timestamp) return "Never";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "Never";
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}
