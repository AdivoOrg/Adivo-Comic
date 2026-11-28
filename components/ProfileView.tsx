"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, Copy, Pencil } from "lucide-react";
import { ErrorState, StateView } from "@/components/StateViews";
import { formatTimestamp, relativeTime } from "@/lib/format";
import { apiGet } from "@/lib/apiClient";
import { useAccount } from "@/lib/useAccount";
import { useAuth } from "@/lib/useAuth";
import type { ActivityItem, ProfileInput } from "@/lib/types";

interface EditState {
  display_name: string;
  bio: string;
  avatar_url: string;
}

function avatarInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "AD";
  return trimmed.slice(0, 2).toUpperCase();
}

export function ProfileView() {
  const { user, session, ready } = useAuth();
  const { profile, profileError, reloadProfile, saveProfile, history, busy, library } = useAccount();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<EditState>({ display_name: "", bio: "", avatar_url: "" });
  const [formError, setFormError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [activityState, setActivityState] = useState<{ key: string; items: ActivityItem[] }>({
    key: "",
    items: []
  });
  const username = profile?.username ?? "";
  const activityKey = profile?.visibility.show_history && username ? `activity:${username}` : "";
  const activity = activityState.key === activityKey ? activityState.items : [];

  useEffect(() => {
    if (!activityKey || !username) return;
    let cancelled = false;
    void apiGet<{ data: ActivityItem[] }>(`/api/profiles/${username}/activity`)
      .then((payload) => {
        if (!cancelled) setActivityState({ key: activityKey, items: payload.data });
      })
      .catch(() => {
        if (!cancelled) setActivityState({ key: activityKey, items: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [activityKey, username]);

  const openEditor = () => {
    if (!profile) return;
    setDraft({
      display_name: profile.display_name,
      bio: profile.bio,
      avatar_url: profile.avatar_url
    });
    setFormError(null);
    setEditing(true);
  };

  if (!ready) {
    return (
      <div className="container">
        <StateView title="Preparing profile" message="Checking your session…" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="container">
        <div className="page-head">
          <h1 className="page-title">Profile</h1>
        </div>
        <StateView
          title="You are browsing as a guest"
          message="Sign in to manage your profile, privacy, and reading preferences."
          action={
            <Link className="btn btn-primary btn-sm" href="/auth">
              Sign in
            </Link>
          }
        />
      </div>
    );
  }

  if (profileError && !profile) {
    return (
      <div className="container">
        <div className="page-head">
          <h1 className="page-title">Profile</h1>
        </div>
        <ErrorState message={profileError} onRetry={() => void reloadProfile()} />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="container">
        <div className="page-head">
          <h1 className="page-title">Profile</h1>
        </div>
        <StateView title="Preparing profile" message="Creating your reader profile…" />
      </div>
    );
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const displayName = draft.display_name.trim();
    const bio = draft.bio.trim();
    const avatarUrl = draft.avatar_url.trim();
    if (displayName.length < 1 || displayName.length > 40) {
      setFormError("Display name must be between 1 and 40 characters.");
      return;
    }
    if (bio.length > 300) {
      setFormError("Bio must be 300 characters or fewer.");
      return;
    }
    if (avatarUrl && !avatarUrl.startsWith("https://")) {
      setFormError("Avatar must be a secure https image URL, or left empty.");
      return;
    }
    const input: ProfileInput = {
      display_name: displayName,
      bio,
      avatar_url: avatarUrl
    };
    const saved = await saveProfile(input);
    if (saved) setEditing(false);
    else setFormError("That update could not be saved. Try again.");
  };

  const copyHandle = async () => {
    const url = `${window.location.origin}/profile/${profile.username}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const reading = library.filter((entry) => entry.status === "reading").length;

  return (
    <div className="container">
      <div className="page-head">
        <h1 className="page-title">Profile</h1>
        <p className="page-subtitle">Your public reader identity and privacy controls.</p>
      </div>

      <section className="section profile-card" style={{ paddingTop: 12 }}>
        <div className="profile-head">
          <div className="avatar-btn avatar-lg">
            {profile.avatar_url ? (
              <Image
                src={profile.avatar_url}
                alt=""
                width={64}
                height={64}
                referrerPolicy="no-referrer"
                unoptimized
              />
            ) : (
              avatarInitials(profile.display_name)
            )}
          </div>
          <div className="profile-head-text">
            <div className="profile-name">{profile.display_name}</div>
            <div className="profile-handle">
              @{profile.username}
              <button
                className="icon-btn icon-btn-plain icon-btn-inline"
                type="button"
                aria-label="Copy public profile link"
                onClick={() => void copyHandle()}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>
            <div className="profile-meta">
              <span>{session.role === "admin" ? "Admin account" : "Reader account"}</span>
              <span>Joined {formatTimestamp(profile.created_at)}</span>
            </div>
          </div>
          <div className="profile-head-action">
            {editing ? null : (
              <button className="btn btn-secondary btn-sm" type="button" onClick={openEditor}>
                <Pencil size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
                Edit profile
              </button>
            )}
          </div>
        </div>

        {profile.bio ? <p className="profile-bio">{profile.bio}</p> : null}

        <div className="stat-row" role="group" aria-label="Reading statistics">
          <div className="stat-cell">
            <span className="stat-value">{profile.stats.saved}</span>
            <span className="stat-label">Saved</span>
          </div>
          <div className="stat-cell">
            <span className="stat-value">{reading || profile.stats.reading}</span>
            <span className="stat-label">Reading</span>
          </div>
          <div className="stat-cell">
            <span className="stat-value">{profile.stats.completed}</span>
            <span className="stat-label">Completed</span>
          </div>
        </div>

        {editing ? (
          <form className="profile-form" onSubmit={submit}>
            <div>
              <label className="label" htmlFor="profile-display-name">
                Display name
              </label>
              <input
                id="profile-display-name"
                className="input"
                value={draft.display_name}
                maxLength={40}
                onChange={(event) => setDraft({ ...draft, display_name: event.target.value })}
              />
            </div>
            <div>
              <label className="label" htmlFor="profile-bio">
                Bio
              </label>
              <textarea
                id="profile-bio"
                className="input input-area"
                rows={3}
                maxLength={300}
                value={draft.bio}
                onChange={(event) => setDraft({ ...draft, bio: event.target.value })}
              />
              <span className="field-hint">{draft.bio.length}/300</span>
            </div>
            <div>
              <label className="label" htmlFor="profile-avatar">
                Avatar URL
              </label>
              <input
                id="profile-avatar"
                className="input"
                type="url"
                placeholder="https://example.com/avatar.png"
                value={draft.avatar_url}
                onChange={(event) => setDraft({ ...draft, avatar_url: event.target.value })}
              />
            </div>
            <div>
              <label className="label" htmlFor="profile-username">
                Username
              </label>
              <input id="profile-username" className="input" value={profile.username} readOnly disabled />
              <span className="field-hint">Usernames are permanent and cannot be changed.</span>
            </div>
            {formError ? (
              <div className="auth-error" role="alert">
                {formError}
              </div>
            ) : null}
            <div className="profile-form-actions">
              <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>
                Save changes
              </button>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                disabled={busy}
                onClick={() => {
                  setFormError(null);
                  setEditing(false);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}

        <dl className="meta-rows" style={{ marginTop: 18 }}>
          <div className="meta-row">
            <dt>Public profile</dt>
            <dd>
              <Link className="auth-link" href={`/profile/${profile.username}`}>
                /profile/{profile.username}
              </Link>
            </dd>
          </div>
          <div className="meta-row">
            <dt>Reading history visible</dt>
            <dd>{profile.visibility.show_history ? "Public" : "Private"}</dd>
          </div>
          <div className="meta-row">
            <dt>Library size visible</dt>
            <dd>{profile.visibility.show_library ? "Public" : "Private"}</dd>
          </div>
          <div className="meta-row">
            <dt>Activity stats visible</dt>
            <dd>{profile.visibility.show_activity ? "Public" : "Private"}</dd>
          </div>
        </dl>
        <div style={{ display: "flex", gap: 10, marginTop: 16, flexWrap: "wrap" }}>
          <Link className="btn btn-secondary btn-sm" href="/settings">
            Privacy and preferences
          </Link>
          <Link className="btn btn-ghost btn-sm" href="/library">
            Library
          </Link>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 8 }}>
        <h2 className="section-title">
          Reading activity
          <span className="explore-count">{activity.length || history.length}</span>
        </h2>
        {activity.length === 0 && history.length === 0 ? (
          <StateView title="No activity yet" message="Chapters you read will show up here." />
        ) : (
          <ul className="activity-list">
            {(activity.length > 0 ? activity : history.slice(0, 8)).map((item) => {
              const entry = item as ActivityItem & { comic_id: string };
              return (
                <li key={entry.comic_id} className="activity-row">
                  <div className="activity-thumb">
                    {entry.poster ? (
                      <Image
                        src={entry.poster}
                        alt=""
                        fill
                        sizes="44px"
                        referrerPolicy="no-referrer"
                        unoptimized
                      />
                    ) : null}
                  </div>
                  <div className="activity-text">
                    <Link href={`/comic/${entry.comic_id}`}>{entry.title}</Link>
                    <span>
                      {entry.chapter_label} · {relativeTime(entry.updated_at)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
