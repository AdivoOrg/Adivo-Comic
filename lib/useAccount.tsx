"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from "@/lib/apiClient";
import {
  enqueue,
  flushQueue,
  readQueue,
  setQueueOwner,
  type QueuedAction
} from "@/lib/accountQueue";
import { useAuth } from "@/lib/useAuth";
import type {
  HistoryEntry,
  HistoryInput,
  LibraryEntry,
  LibraryStatus,
  NotificationItem,
  Profile,
  ProfileInput,
  ReaderPreferences
} from "@/lib/types";

interface ListResponse<T> {
  data: T[];
  count?: number;
}

interface NotificationResponse {
  data: NotificationItem[];
  unread: number;
}

interface ProfileResponse {
  data: Profile;
}

interface SettingsResponse {
  data: { reader: ReaderPreferences };
}

interface HistoryWriteResponse {
  data: HistoryEntry;
  applied: boolean;
}

const DEFAULT_READER: ReaderPreferences = {
  page_gap: "none",
  auto_scroll: false,
  auto_scroll_speed: 4,
  fit_width: true
};

type QueueOutcome = "applied" | "queued" | "failed";

interface AccountState {
  uid: string | null;
  profile: Profile | null;
  profileError: string | null;
  library: LibraryEntry[];
  libraryLoaded: boolean;
  libraryError: string | null;
  history: HistoryEntry[];
  historyLoaded: boolean;
  historyError: string | null;
  notifications: NotificationItem[];
  notificationsLoaded: boolean;
  unread: number;
  reader: ReaderPreferences;
  readerLoaded: boolean;
  pending: number;
  busy: boolean;
  notice: string | null;
}

interface AccountContextValue extends AccountState {
  reloadProfile: () => Promise<void>;
  saveProfile: (input: ProfileInput) => Promise<Profile | null>;
  reloadLibrary: () => Promise<void>;
  toggleSaved: (comicId: string, title: string) => Promise<boolean>;
  setLibraryStatus: (comicId: string, status: LibraryStatus) => Promise<void>;
  removeLibraryEntry: (comicId: string) => Promise<void>;
  reloadHistory: () => Promise<void>;
  recordHistory: (input: HistoryInput) => Promise<void>;
  removeHistoryEntry: (comicId: string) => Promise<void>;
  clearHistory: () => Promise<void>;
  reloadNotifications: () => Promise<void>;
  markNotificationsRead: (ids: string[], all: boolean) => Promise<void>;
  saveReader: (next: Partial<ReaderPreferences>) => Promise<void>;
  resetReader: () => void;
  dismissNotice: () => void;
}

const EMPTY_STATE: AccountState = {
  uid: null,
  profile: null,
  profileError: null,
  library: [],
  libraryLoaded: false,
  libraryError: null,
  history: [],
  historyLoaded: false,
  historyError: null,
  notifications: [],
  notificationsLoaded: false,
  unread: 0,
  reader: DEFAULT_READER,
  readerLoaded: false,
  pending: 0,
  busy: false,
  notice: null
};

const AccountContext = createContext<AccountContextValue | null>(null);

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const { user, ready } = useAuth();
  const uid = user?.uid ?? null;
  const [stored, setStored] = useState<AccountState>(EMPTY_STATE);
  const state = useMemo<AccountState>(
    () => (stored.uid === uid ? stored : { ...EMPTY_STATE, uid }),
    [stored, uid]
  );
  const lastReload = useRef<{ library: number; history: number; notifications: number }>({
    library: 0,
    history: 0,
    notifications: 0
  });
  const historyThrottle = useRef<Map<string, number>>(new Map());

  const patch = useCallback(
    (changes: Partial<AccountState>) => {
      setStored((current) => ({ ...current, ...changes, uid }));
    },
    [uid]
  );

  const runQueued = useCallback(
    async (action: QueuedAction, apply: () => Promise<void>): Promise<QueueOutcome> => {
      try {
        await apply();
        return "applied";
      } catch (caught) {
        const error = caught as { status?: number; message?: string };
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const retryable = offline || !error.status || error.status >= 500 || error.status === 429;
        if (retryable) {
          const queued = enqueue(action);
          patch({
            pending: queued.length,
            notice: offline
              ? "Saved offline. It will sync when you reconnect."
              : "Could not reach the server. The change is queued and will sync shortly."
          });
          return "queued";
        }
        patch({ notice: error.message ?? "That change could not be saved." });
        return "failed";
      }
    },
    [patch]
  );

  const reloadProfile = useCallback(async () => {
    if (!uid) {
      patch({ profile: null, profileError: null });
      return;
    }
    try {
      const payload = await apiGet<ProfileResponse>("/api/me/profile");
      patch({ profile: payload.data, profileError: null });
    } catch (caught) {
      patch({ profileError: (caught as Error).message });
    }
  }, [patch, uid]);

  const reloadLibrary = useCallback(async () => {
    if (!uid) {
      patch({ library: [], libraryLoaded: true, libraryError: null });
      return;
    }
    try {
      const payload = await apiGet<ListResponse<LibraryEntry>>("/api/me/library");
      lastReload.current.library = Date.now();
      patch({ library: payload.data, libraryLoaded: true, libraryError: null });
    } catch (caught) {
      const message = (caught as Error).message;
      setStored((current) =>
        current.library.length > 0
          ? {
              ...current,
              uid,
              libraryLoaded: true,
              libraryError: null,
              notice: "Library could not refresh. Showing your last synced list."
            }
          : { ...current, uid, libraryLoaded: true, libraryError: message }
      );
    }
  }, [patch, uid]);

  const reloadHistory = useCallback(async () => {
    if (!uid) {
      patch({ history: [], historyLoaded: true, historyError: null });
      return;
    }
    try {
      const payload = await apiGet<ListResponse<HistoryEntry>>("/api/me/history?limit=60");
      lastReload.current.history = Date.now();
      patch({ history: payload.data, historyLoaded: true, historyError: null });
    } catch (caught) {
      const message = (caught as Error).message;
      setStored((current) =>
        current.history.length > 0
          ? {
              ...current,
              uid,
              historyLoaded: true,
              historyError: null,
              notice: "History could not refresh. Showing your last synced progress."
            }
          : { ...current, uid, historyLoaded: true, historyError: message }
      );
    }
  }, [patch, uid]);

  const reloadNotifications = useCallback(async () => {
    if (!uid) {
      patch({ notifications: [], notificationsLoaded: true, unread: 0 });
      return;
    }
    try {
      const payload = await apiGet<NotificationResponse>("/api/me/notifications");
      lastReload.current.notifications = Date.now();
      patch({
        notifications: payload.data,
        notificationsLoaded: true,
        unread: payload.unread
      });
    } catch {
      patch({ notificationsLoaded: true });
    }
  }, [patch, uid]);

  const reloadReader = useCallback(async () => {
    if (!uid) {
      patch({ reader: DEFAULT_READER, readerLoaded: true });
      return;
    }
    try {
      const payload = await apiGet<SettingsResponse>("/api/me/settings");
      patch({ reader: payload.data.reader, readerLoaded: true });
    } catch {
      patch({ readerLoaded: true });
    }
  }, [patch, uid]);

  useEffect(() => {
    setQueueOwner(uid);
    if (!uid) historyThrottle.current.clear();
  }, [uid]);

  useEffect(() => {
    if (!ready || !uid) return;
    let cancelled = false;
    void (async () => {
      const flushed = await flushQueue(navigator.onLine);
      if (cancelled) return;
      await Promise.all([
        reloadProfile(),
        reloadLibrary(),
        reloadHistory(),
        reloadNotifications(),
        reloadReader()
      ]);
      if (cancelled) return;
      patch({ pending: readQueue().length, notice: flushed.applied > 0 ? "Offline changes synced." : null });
    })();
    return () => {
      cancelled = true;
    };
  }, [
    ready,
    uid,
    reloadProfile,
    reloadLibrary,
    reloadHistory,
    reloadNotifications,
    reloadReader,
    patch
  ]);

  useEffect(() => {
    if (!uid) return;
    const onOnline = () => {
      void (async () => {
        const flushed = await flushQueue(true);
        if (flushed.applied === 0) return;
        await Promise.all([reloadLibrary(), reloadHistory(), reloadNotifications(), reloadProfile()]);
        patch({ pending: readQueue().length, notice: "Offline changes synced." });
      })();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [uid, reloadLibrary, reloadHistory, reloadNotifications, reloadProfile, patch]);

  const saveProfile = useCallback(
    async (input: ProfileInput) => {
      try {
        patch({ busy: true });
        const payload = await apiPut<ProfileResponse>("/api/me/profile", input);
        patch({ profile: payload.data, profileError: null, notice: "Profile updated." });
        return payload.data;
      } catch (caught) {
        patch({ notice: (caught as Error).message });
        return null;
      } finally {
        patch({ busy: false });
      }
    },
    [patch]
  );

  const toggleSaved = useCallback(
    async (comicId: string, title: string) => {
      if (!uid) {
        patch({ notice: "Sign in to save comics to your library." });
        return false;
      }
      const previous = state.library;
      const existing = previous.find((entry) => entry.comic_id === comicId);
      if (existing) {
        patch({ library: previous.filter((entry) => entry.comic_id !== comicId) });
        const outcome = await runQueued({ kind: "library-remove", comicId }, async () => {
          await apiDelete(`/api/me/library/${encodeURIComponent(comicId)}`);
        });
        if (outcome === "failed") patch({ library: previous });
        if (outcome === "applied") {
          await reloadLibrary();
          await reloadProfile();
        }
        return false;
      }
      const optimistic: LibraryEntry = {
        comic_id: comicId,
        title,
        poster: "",
        type: "other",
        status: "planning",
        saved_at: Date.now(),
        updated_at: Date.now()
      };
      patch({ library: [optimistic, ...previous] });
      const outcome = await runQueued({ kind: "library-save", comicId }, async () => {
        await apiPost("/api/me/library", { comic_id: comicId });
      });
      if (outcome === "failed") patch({ library: previous });
      if (outcome === "applied") {
        await reloadLibrary();
        await reloadProfile();
      }
      return true;
    },
    [patch, reloadLibrary, reloadProfile, runQueued, state.library, uid]
  );

  const setLibraryStatus = useCallback(
    async (comicId: string, status: LibraryStatus) => {
      if (!uid) return;
      const previous = state.library;
      patch({
        library: previous.map((entry) =>
          entry.comic_id === comicId ? { ...entry, status, updated_at: Date.now() } : entry
        )
      });
      const outcome = await runQueued({ kind: "library-status", comicId, status }, async () => {
        await apiPatch(`/api/me/library/${encodeURIComponent(comicId)}`, { status });
      });
      if (outcome === "failed") patch({ library: previous });
      if (outcome === "applied") await reloadProfile();
    },
    [patch, reloadProfile, runQueued, state.library, uid]
  );

  const removeLibraryEntry = useCallback(
    async (comicId: string) => {
      if (!uid) return;
      const previous = state.library;
      patch({ library: previous.filter((entry) => entry.comic_id !== comicId) });
      const outcome = await runQueued({ kind: "library-remove", comicId }, async () => {
        await apiDelete(`/api/me/library/${encodeURIComponent(comicId)}`);
      });
      if (outcome === "failed") patch({ library: previous });
      if (outcome === "applied") await reloadProfile();
    },
    [patch, reloadProfile, runQueued, state.library, uid]
  );

  const recordHistory = useCallback(
    async (input: HistoryInput) => {
      if (!uid) return;
      const now = Date.now();
      const last = historyThrottle.current.get(input.comic_id) ?? 0;
      const forced = input.client_updated_at !== undefined;
      if (!forced && now - last < 8_000) return;
      historyThrottle.current.set(input.comic_id, now);
      const action: QueuedAction = {
        kind: "history",
        comicId: input.comic_id,
        chapterId: input.chapter_id,
        page: input.page ?? 0,
        pageCount: input.page_count ?? 0,
        at: input.client_updated_at ?? now
      };
      await runQueued(action, async () => {
        const payload = await apiPost<HistoryWriteResponse>("/api/me/history", {
          comic_id: input.comic_id,
          chapter_id: input.chapter_id,
          page: input.page ?? 0,
          page_count: input.page_count ?? 0,
          client_updated_at: input.client_updated_at ?? now
        });
        setStored((current) => {
          if (!payload.applied) return current;
          const rest = current.history.filter((entry) => entry.comic_id !== input.comic_id);
          return { ...current, history: [payload.data, ...rest], uid };
        });
      });
    },
    [runQueued, uid]
  );

  const removeHistoryEntry = useCallback(
    async (comicId: string) => {
      if (!uid) return;
      const previous = state.history;
      patch({ history: previous.filter((entry) => entry.comic_id !== comicId) });
      const outcome = await runQueued({ kind: "history-remove", comicId }, async () => {
        await apiDelete(`/api/me/history/${encodeURIComponent(comicId)}`);
      });
      if (outcome === "failed") patch({ history: previous });
    },
    [patch, runQueued, state.history, uid]
  );

  const clearHistory = useCallback(async () => {
    if (!uid) return;
    const previous = state.history;
    patch({ history: [] });
    const outcome = await runQueued({ kind: "history-clear" }, async () => {
      await apiDelete("/api/me/history");
    });
    if (outcome === "failed") patch({ history: previous });
  }, [patch, runQueued, state.history, uid]);

  const markNotificationsRead = useCallback(
    async (ids: string[], all: boolean) => {
      if (!uid) return;
      const previousItems = state.notifications;
      const previousUnread = state.unread;
      patch({
        notifications: previousItems.map((item) =>
          all || ids.includes(item.id) ? { ...item, read: true } : item
        ),
        unread: all ? 0 : Math.max(0, previousUnread - ids.length)
      });
      const outcome = await runQueued({ kind: "notifications-read", ids, all }, async () => {
        await apiPost("/api/me/notifications/read", { ids, all });
      });
      if (outcome === "failed") {
        patch({ notifications: previousItems, unread: previousUnread });
      } else if (outcome === "applied") {
        await reloadNotifications();
      }
    },
    [patch, reloadNotifications, runQueued, state.notifications, state.unread, uid]
  );

  const saveReader = useCallback(
    async (next: Partial<ReaderPreferences>) => {
      const merged = { ...state.reader, ...next };
      patch({ reader: merged });
      if (!uid) return;
      try {
        const payload = await apiPut<SettingsResponse>("/api/me/settings", {
          reader: {
            page_gap: merged.page_gap,
            auto_scroll: merged.auto_scroll,
            auto_scroll_speed: merged.auto_scroll_speed,
            fit_width: merged.fit_width
          }
        });
        patch({ reader: payload.data.reader });
      } catch (caught) {
        patch({ notice: (caught as Error).message });
      }
    },
    [patch, state.reader, uid]
  );

  const resetReader = useCallback(() => {
    patch({ reader: DEFAULT_READER });
  }, [patch]);

  const dismissNotice = useCallback(() => patch({ notice: null }), [patch]);

  const value = useMemo<AccountContextValue>(
    () => ({
      ...state,
      reloadProfile,
      saveProfile,
      reloadLibrary,
      toggleSaved,
      setLibraryStatus,
      removeLibraryEntry,
      reloadHistory,
      recordHistory,
      removeHistoryEntry,
      clearHistory,
      reloadNotifications,
      markNotificationsRead,
      saveReader,
      resetReader,
      dismissNotice
    }),
    [
      state,
      reloadProfile,
      saveProfile,
      reloadLibrary,
      toggleSaved,
      setLibraryStatus,
      removeLibraryEntry,
      reloadHistory,
      recordHistory,
      removeHistoryEntry,
      clearHistory,
      reloadNotifications,
      markNotificationsRead,
      saveReader,
      resetReader,
      dismissNotice
    ]
  );

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount(): AccountContextValue {
  const context = useContext(AccountContext);
  if (!context) throw new Error("useAccount must be used inside AccountProvider");
  return context;
}
