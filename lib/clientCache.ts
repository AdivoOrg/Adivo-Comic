interface CacheEntry {
  payload: unknown;
  at: number;
}

const entries = new Map<string, CacheEntry>();

function scopeKey(path: string, identity?: string | null): string {
  return `${identity ? `uid:${identity}` : "guest"}|${path}`;
}

export function peekCache<T>(
  path: string,
  ttlMs: number,
  identity?: string | null
): { value: T; stale: boolean } | null {
  const entry = entries.get(scopeKey(path, identity));
  if (!entry) return null;
  const age = Date.now() - entry.at;
  if (age > ttlMs * 2) {
    entries.delete(scopeKey(path, identity));
    return null;
  }
  return { value: entry.payload as T, stale: age > ttlMs };
}

export async function loadCache<T>(
  path: string,
  fetcher: () => Promise<T>,
  identity?: string | null
): Promise<T> {
  const payload = await fetcher();
  entries.set(scopeKey(path, identity), { payload, at: Date.now() });
  return payload;
}

export const railScrollPositions = new Map<string, number>();
