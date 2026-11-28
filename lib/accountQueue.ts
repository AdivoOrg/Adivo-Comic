import { apiDelete, apiPatch, apiPost, apiPut } from "@/lib/apiClient";

export type QueuedAction =
  | { kind: "library-save"; comicId: string; status?: string }
  | { kind: "library-status"; comicId: string; status: string }
  | { kind: "library-remove"; comicId: string }
  | { kind: "history"; comicId: string; chapterId: string; page: number; pageCount: number; at: number }
  | { kind: "history-remove"; comicId: string }
  | { kind: "history-clear" }
  | { kind: "notifications-read"; ids: string[]; all: boolean };

interface QueuedEntry {
  id: string;
  owner: string;
  action: QueuedAction;
  queuedAt: number;
}

let queueOwner: string | null = null;

export function setQueueOwner(uid: string | null): void {
  queueOwner = uid;
}

const STORAGE_KEY = "adivo:account-queue";
const MAX_ENTRIES = 40;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

export function readQueue(): QueuedEntry[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QueuedEntry[];
    if (!Array.isArray(parsed)) return [];
    if (!queueOwner) return [];
    return parsed.filter(
      (entry) =>
        entry &&
        entry.action &&
        entry.owner === queueOwner &&
        Date.now() - entry.queuedAt < MAX_AGE_MS
    );
  } catch {
    return [];
  }
}

function writeQueue(entries: QueuedEntry[]): void {
  if (!isBrowser()) return;
  try {
    if (entries.length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {
    window.localStorage.removeItem(STORAGE_KEY);
  }
}

function actionKey(action: QueuedAction): string {
  switch (action.kind) {
    case "library-save":
    case "library-status":
    case "library-remove":
    case "history":
    case "history-remove":
      return `${action.kind}:${action.comicId}`;
    default:
      return action.kind;
  }
}

export function enqueue(action: QueuedAction): QueuedEntry[] {
  const key = actionKey(action);
  const kept = readQueue().filter((entry) => actionKey(entry.action) !== key);
  if (!queueOwner) return kept;
  const next = [
    ...kept,
    { id: `${key}:${Date.now()}`, owner: queueOwner, action, queuedAt: Date.now() }
  ];
  writeQueue(next);
  return next;
}

export function pendingCount(): number {
  return readQueue().length;
}

async function execute(action: QueuedAction): Promise<void> {
  switch (action.kind) {
    case "library-save":
      await apiPost("/api/me/library", { comic_id: action.comicId, status: action.status });
      return;
    case "library-status":
      await apiPatch(`/api/me/library/${encodeURIComponent(action.comicId)}`, { status: action.status });
      return;
    case "library-remove":
      await apiDelete(`/api/me/library/${encodeURIComponent(action.comicId)}`);
      return;
    case "history":
      await apiPost("/api/me/history", {
        comic_id: action.comicId,
        chapter_id: action.chapterId,
        page: action.page,
        page_count: action.pageCount,
        client_updated_at: action.at
      });
      return;
    case "history-remove":
      await apiDelete(`/api/me/history/${encodeURIComponent(action.comicId)}`);
      return;
    case "history-clear":
      await apiDelete("/api/me/history");
      return;
    case "notifications-read":
      await apiPost("/api/me/notifications/read", { ids: action.ids, all: action.all });
      return;
  }
}

export interface FlushResult {
  applied: number;
  remaining: number;
}

export async function flushQueue(isOnline: boolean): Promise<FlushResult> {
  const entries = readQueue();
  if (entries.length === 0 || !isOnline) return { applied: 0, remaining: entries.length };
  let applied = 0;
  const failed: QueuedEntry[] = [];
  for (const entry of entries) {
    try {
      await execute(entry.action);
      applied += 1;
    } catch (caught) {
      const status = (caught as { status?: number }).status ?? 0;
      if (status >= 400 && status < 500 && status !== 429) continue;
      failed.push(entry);
      break;
    }
  }
  const index = entries.findIndex((entry) => failed.includes(entry));
  const untouched = index >= 0 ? entries.slice(index + 1).filter((entry) => !failed.includes(entry)) : [];
  writeQueue([...failed, ...untouched]);
  return { applied, remaining: failed.length + untouched.length };
}
