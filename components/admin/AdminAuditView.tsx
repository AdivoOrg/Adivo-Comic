"use client";

import { apiGet } from "@/lib/apiClient";
import { formatTimestamp, relativeTime } from "@/lib/format";
import { AdminFeedback, useAdminResource } from "@/lib/useAdminResource";
import type { AdminAuditEntry } from "@/lib/types";

function detailText(detail: Record<string, unknown>): string {
  const parts = Object.entries(detail ?? {})
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => `${key}=${typeof value === "object" ? JSON.stringify(value) : String(value)}`);
  return parts.length ? parts.join(" · ") : "no detail recorded";
}

export function AdminAuditView() {
  const resource = useAdminResource<AdminAuditEntry[]>("/api/admin/audit", () =>
    apiGet<{ data: AdminAuditEntry[] }>("/api/admin/audit?limit=100").then((payload) => payload.data)
  );
  const entries = resource.data ?? [];

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h1 className="admin-title">Audit log</h1>
          <p className="admin-subtitle">
            Every privileged action is written server-side with the acting admin UID, the target, and
            a non-secret detail summary. Entries are kept newest first and pruned automatically.
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" type="button" onClick={resource.reload} disabled={resource.busy}>
          Refresh
        </button>
      </div>

      {resource.error ? (
        <AdminFeedback message={{ text: resource.error, tone: "error" }} onDismiss={resource.reload} />
      ) : null}

      {!resource.ready ? (
        <div className="admin-loading" role="status">
          Loading audit entries…
        </div>
      ) : entries.length === 0 ? (
        <p className="admin-empty">No privileged actions recorded yet.</p>
      ) : (
        <ul className="admin-audit">
          {entries.map((entry) => (
            <li className="admin-audit-row" key={entry.key}>
              <span className="admin-action-tag">{entry.action}</span>
              <span className="admin-audit-main">
                <span className="admin-list-meta">
                  <span className="admin-mono">{entry.target ?? "—"}</span>
                  <span>admin {entry.admin}</span>
                  {entry.at ? (
                    <span>
                      {formatTimestamp(entry.at)} · {relativeTime(entry.at)}
                    </span>
                  ) : null}
                </span>
                <span className="admin-audit-detail">{detailText(entry.detail)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
