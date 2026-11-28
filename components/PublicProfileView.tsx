"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { StateView, ErrorState } from "@/components/StateViews";
import { apiGet } from "@/lib/apiClient";
import { formatTimestamp, languageName, relativeTime } from "@/lib/format";
import { ProfilePosts } from "@/components/community/ProfilePosts";
import type { ActivityItem, PublicProfile } from "@/lib/types";

interface PublicResult {
  key: string;
  error: string | null;
  notFound: boolean;
  profile: PublicProfile | null;
  activity: ActivityItem[];
}

interface PublicProfileViewProps {
  username: string;
}

function initials(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed.slice(0, 2).toUpperCase() : "AD";
}

export function PublicProfileView({ username }: PublicProfileViewProps) {
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${username}:${attempt}`;
  const [result, setResult] = useState<PublicResult>({
    key: "",
    error: null,
    notFound: false,
    profile: null,
    activity: []
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const payload = await apiGet<{ data: PublicProfile }>(
          `/api/profiles/${encodeURIComponent(username)}`
        );
        const activity = payload.data.show_history
          ? (
              await apiGet<{ data: ActivityItem[] }>(
                `/api/profiles/${encodeURIComponent(username)}/activity`
              )
            ).data
          : [];
        if (!cancelled) {
          setResult({ key: requestKey, error: null, notFound: false, profile: payload.data, activity });
        }
      } catch (caught) {
        if (cancelled) return;
        const error = caught as { status?: number; code?: string; message?: string };
        const missing = error.status === 404 || error.code === "invalid_username";
        setResult({
          key: requestKey,
          error: missing ? null : error.message ?? "Profile unavailable.",
          notFound: missing,
          profile: null,
          activity: []
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [username, attempt, requestKey]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const loading = result.key !== requestKey;

  if (loading) {
    return (
      <div className="container">
        <div className="skeleton skeleton-title" style={{ marginTop: 24 }} aria-hidden="true" />
        <div className="skeleton skeleton-line" style={{ width: "60%" }} aria-hidden="true" />
      </div>
    );
  }

  if (result.notFound) {
    return (
      <div className="container">
        <StateView
          title="Reader not found"
          message={`No public profile exists for @${username}.`}
          action={
            <Link className="btn btn-secondary btn-sm" href="/explore">
              Browse the catalog
            </Link>
          }
        />
      </div>
    );
  }

  if (result.error || !result.profile) {
    return (
      <div className="container">
        <ErrorState message={result.error ?? "Profile unavailable."} onRetry={retry} />
      </div>
    );
  }

  const profile = result.profile;

  return (
    <div className="container">
      <div className="page-head">
        <h1 className="page-title">Reader profile</h1>
        <p className="page-subtitle">What this reader chooses to share publicly.</p>
      </div>

      <section className="section" style={{ paddingTop: 12 }}>
        <div className="profile-card">
          <div className="profile-head">
            <span className="avatar-lg">
              {profile.avatar_url ? (
                <Image
                  src={profile.avatar_url}
                  alt=""
                  width={62}
                  height={62}
                  referrerPolicy="no-referrer"
                  unoptimized
                />
              ) : (
                initials(profile.display_name || profile.username)
              )}
            </span>
            <div className="profile-head-text">
              <h2 className="profile-name">{profile.display_name || profile.username}</h2>
              <p className="profile-handle">@{profile.username}</p>
              <div className="profile-meta">
                {profile.member_since ? <span>Joined {formatTimestamp(profile.member_since)}</span> : null}
              </div>
            </div>
          </div>
          {profile.bio ? <p className="profile-bio">{profile.bio}</p> : null}
          <div className="stat-row">
            <div className="stat-cell">
              <span className="stat-value">{profile.stats.saved}</span>
              <span className="stat-label">Saved</span>
            </div>
            <div className="stat-cell">
              <span className="stat-value">{profile.stats.reading}</span>
              <span className="stat-label">Reading</span>
            </div>
            <div className="stat-cell">
              <span className="stat-value">{profile.stats.completed}</span>
              <span className="stat-label">Completed</span>
            </div>
          </div>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 8 }}>
        <h2 className="section-title">Community posts</h2>
        <ProfilePosts username={profile.username} />
      </section>

      <section className="section" style={{ paddingTop: 8, paddingBottom: 28 }}>
        <h2 className="section-title">
          Reading activity
          <span className="explore-count">{result.activity.length}</span>
        </h2>
        {!profile.show_history ? (
          <StateView
            title="Activity is private"
            message="This reader keeps their reading history hidden."
          />
        ) : result.activity.length === 0 ? (
          <StateView title="No activity yet" message="Nothing has been read recently." />
        ) : (
          <ul className="activity-list">
            {result.activity.map((item) => (
              <li className="activity-row" key={`${item.comic_id}-${item.updated_at}`}>
                <div className="activity-thumb">
                  {item.poster ? (
                    <Image
                      src={item.poster}
                      alt=""
                      fill
                      sizes="34px"
                      referrerPolicy="no-referrer"
                      unoptimized
                    />
                  ) : null}
                </div>
                <div className="activity-text">
                  <Link href={`/comic/${item.comic_id}`}>{item.title}</Link>
                  <span>
                    {item.chapter_label} · {languageName(item.lang)} · {relativeTime(item.updated_at)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
