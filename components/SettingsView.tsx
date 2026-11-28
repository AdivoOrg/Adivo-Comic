"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { StateView } from "@/components/StateViews";
import { useAccount } from "@/lib/useAccount";
import { useAuth } from "@/lib/useAuth";
import { useTheme } from "@/lib/useTheme";
import type { ProfileVisibility, ReaderPreferences } from "@/lib/types";

type ThemeChoice = "light" | "dark" | "system";

const STORAGE_KEY = "adivo:theme";
const CHANGE_EVENT = "adivo:theme-choice";
const PAGE_GAPS: ReaderPreferences["page_gap"][] = ["none", "small", "medium", "large"];

function subscribe(callback: () => void): () => void {
  window.addEventListener("storage", callback);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

function getSnapshot(): ThemeChoice {
  const stored = window.localStorage.getItem(STORAGE_KEY);
  return stored === "light" || stored === "dark" ? stored : "system";
}

function getServerSnapshot(): ThemeChoice {
  return "system";
}

function Toggle({
  id,
  label,
  hint,
  checked,
  onChange
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="setting-row">
      <div className="setting-text">
        <label htmlFor={id}>{label}</label>
        <span>{hint}</span>
      </div>
      <button
        id={id}
        className="toggle"
        type="button"
        role="switch"
        aria-checked={checked}
        data-on={checked}
        onClick={() => onChange(!checked)}
      >
        <span className="toggle-knob" />
        <span className="sr-only">{label}</span>
      </button>
    </div>
  );
}

export function SettingsView() {
  const { setMode } = useTheme();
  const { user, ready, signOutUser } = useAuth();
  const { profile, reader, readerLoaded, saveReader, reloadProfile, saveProfile, clearHistory, history } =
    useAccount();
  const choice = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (readerLoaded) return;
    void reloadProfile();
  }, [readerLoaded, reloadProfile]);

  const applyTheme = (next: ThemeChoice) => {
    if (next === "system") {
      window.localStorage.removeItem(STORAGE_KEY);
      setMode(window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
    } else {
      window.localStorage.setItem(STORAGE_KEY, next);
      setMode(next);
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  };

  const applyVisibility = (key: keyof ProfileVisibility, next: boolean) => {
    if (!profile) return;
    void saveProfile({ visibility: { [key]: next } });
  };

  return (
    <div className="container">
      <div className="page-head">
        <h1 className="page-title">Settings</h1>
        <p className="page-subtitle">Appearance, reading, privacy, and account controls.</p>
      </div>

      <section className="section settings-block" style={{ paddingTop: 12 }}>
        <h2 className="section-title">Appearance</h2>
        <div className="lang-tabs" role="radiogroup" aria-label="Theme">
          <button
            role="radio"
            type="button"
            aria-checked={choice === "light"}
            data-active={choice === "light"}
            onClick={() => applyTheme("light")}
          >
            <Sun size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
            Light
          </button>
          <button
            role="radio"
            type="button"
            aria-checked={choice === "dark"}
            data-active={choice === "dark"}
            onClick={() => applyTheme("dark")}
          >
            <Moon size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
            Dark
          </button>
          <button
            role="radio"
            type="button"
            aria-checked={choice === "system"}
            data-active={choice === "system"}
            onClick={() => applyTheme("system")}
          >
            <Monitor size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
            System
          </button>
        </div>
        <p className="field-hint">Theme is stored on this device only.</p>
      </section>

      <section className="section settings-block">
        <h2 className="section-title">Reading</h2>
        <div className="setting-row">
          <div className="setting-text">
            <label htmlFor="reader-gap">Page gap</label>
            <span>Space between pages in the reader.</span>
          </div>
          <select
            id="reader-gap"
            className="select select-sm"
            value={reader.page_gap}
            disabled={!ready || !user}
            onChange={(event) =>
              void saveReader({ page_gap: event.target.value as ReaderPreferences["page_gap"] })
            }
          >
            {PAGE_GAPS.map((gap) => (
              <option key={gap} value={gap}>
                {gap.charAt(0).toUpperCase() + gap.slice(1)}
              </option>
            ))}
          </select>
        </div>
        <Toggle
          id="reader-fit"
          label="Fit to width"
          hint="Scale pages to the screen width."
          checked={reader.fit_width}
          onChange={(next) => void saveReader({ fit_width: next })}
        />
        <Toggle
          id="reader-auto"
          label="Auto scroll"
          hint="Scroll pages automatically while reading."
          checked={reader.auto_scroll}
          onChange={(next) => void saveReader({ auto_scroll: next })}
        />
        <div className="setting-row">
          <div className="setting-text">
            <label htmlFor="reader-speed">Auto scroll speed</label>
            <span>Current speed: {reader.auto_scroll_speed} of 10.</span>
          </div>
          <input
            id="reader-speed"
            className="range"
            type="range"
            min={1}
            max={10}
            step={1}
            value={reader.auto_scroll_speed}
            disabled={!ready || !user || !reader.auto_scroll}
            onChange={(event) => void saveReader({ auto_scroll_speed: Number(event.target.value) })}
          />
        </div>
        {!user ? (
          <p className="field-hint">Sign in to sync reading preferences across devices.</p>
        ) : (
          <p className="field-hint">Reading preferences sync with your account.</p>
        )}
      </section>

      <section className="section settings-block">
        <h2 className="section-title">Profile privacy</h2>
        {!user || !profile ? (
          <StateView
            title="Privacy controls need an account"
            message="Sign in to choose what other readers can see."
          />
        ) : (
          <>
            <Toggle
              id="privacy-history"
              label="Show reading history"
              hint="Let others see the chapters you read on your public profile."
              checked={profile.visibility.show_history}
              onChange={(next) => applyVisibility("show_history", next)}
            />
            <Toggle
              id="privacy-library"
              label="Show library size"
              hint="Display how many comics you have saved."
              checked={profile.visibility.show_library}
              onChange={(next) => applyVisibility("show_library", next)}
            />
            <Toggle
              id="privacy-activity"
              label="Show activity stats"
              hint="Display reading and completion counts."
              checked={profile.visibility.show_activity}
              onChange={(next) => applyVisibility("show_activity", next)}
            />
          </>
        )}
      </section>

      <section className="section settings-block">
        <h2 className="section-title">Data</h2>
        <div className="setting-row">
          <div className="setting-text">
            <label htmlFor="clear-history">Clear reading history</label>
            <span>
              {history.length > 0
                ? `Removes ${history.length} stored chapter${history.length === 1 ? "" : "s"} from all devices.`
                : "No stored history on this account."}
            </span>
          </div>
          <button
            id="clear-history"
            className="btn btn-danger btn-sm"
            type="button"
            disabled={!user || history.length === 0}
            onClick={() => void clearHistory()}
          >
            Clear
          </button>
        </div>
      </section>

      <section className="section settings-block">
        <h2 className="section-title">Account</h2>
        {user ? (
          <div className="setting-row">
            <div className="setting-text">
              <label htmlFor="sign-out">Signed in{profile ? ` as @${profile.username}` : ""}</label>
              <span>Sign out on this device. Your library and history stay in your account.</span>
            </div>
            <button
              id="sign-out"
              className="btn btn-secondary btn-sm"
              type="button"
              onClick={() => void signOutUser()}
            >
              Sign out
            </button>
          </div>
        ) : (
          <StateView title="Not signed in" message="Create an account to sync your library and profile." />
        )}
      </section>
    </div>
  );
}
