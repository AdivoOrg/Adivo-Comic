"use client";

import Link from "next/link";
import { apiGet } from "@/lib/apiClient";
import { formatTimestamp, relativeTime } from "@/lib/format";
import { AdminFeedback, useAdminResource } from "@/lib/useAdminResource";
import type { AdminOverview } from "@/lib/types";

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="admin-stat">
      <span className="admin-stat-value">{value}</span>
      <span className="admin-stat-label">{label}</span>
      {hint ? <span className="admin-stat-hint">{hint}</span> : null}
    </div>
  );
}

export function AdminOverviewView() {
  const resource = useAdminResource<AdminOverview>("/api/admin/overview", () =>
    apiGet<{ data: AdminOverview }>("/api/admin/overview").then((payload) => payload.data)
  );
  const data = resource.data;

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h1 className="admin-title">Overview</h1>
          <p className="admin-subtitle">
            Service health and account activity. Admin actions are authorized server-side and
            recorded in the audit log.
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" type="button" onClick={resource.reload} disabled={resource.busy}>
          Refresh
        </button>
      </div>
      <AdminFeedback message={resource.error ? { text: resource.error, tone: "error" } : null} onDismiss={resource.reload} />

      {!resource.ready ? (
        <div className="admin-loading" role="status">
          Loading overview…
        </div>
      ) : !data ? (
        <p className="admin-empty">Overview unavailable.</p>
      ) : (
        <>
          <div className="admin-stats">
            <Stat label="Accounts" value={String(data.accounts_total)} hint="profiles in RTDB" />
            <Stat
              label="Announcements"
              value={`${data.announcements.active} / ${data.announcements.total}`}
              hint="active / total"
            />
            <Stat label="Curated titles" value={String(data.curated_items)} hint="Home carousel, max 12" />
            <Stat
              label="Rate limiter"
              value={data.upstream.count === null ? "—" : `${data.upstream.count}/${data.upstream.limit}`}
              hint={`upstream calls · ${data.upstream.database}`}
            />
          </div>

          <div className="admin-panel">
            <div className="admin-panel-head">
              <h2 className="admin-panel-title">Recent admin actions</h2>
              <Link className="admin-panel-link" href="/admin/audit">
                View audit log
              </Link>
            </div>
            {data.recent_actions.length === 0 ? (
              <p className="admin-empty">No privileged actions recorded yet.</p>
            ) : (
              <ul className="admin-list">
                {data.recent_actions.map((entry, index) => (
                  <li className="admin-list-row" key={`${entry.action}-${entry.at ?? index}`}>
                    <span className="admin-action-tag">{entry.action}</span>
                    <span className="admin-list-main">
                      {entry.target ?? "—"}
                      <span className="admin-list-meta">
                        {entry.at ? `${formatTimestamp(entry.at)} · ${relativeTime(entry.at)}` : "timestamp unknown"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
