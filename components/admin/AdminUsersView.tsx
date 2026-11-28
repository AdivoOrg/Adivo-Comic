"use client";

import { useState } from "react";
import { Eye, EyeOff, RefreshCcw, Search, ShieldOff, ShieldX } from "lucide-react";
import { apiGet, apiPost } from "@/lib/apiClient";
import { formatTimestamp, relativeTime } from "@/lib/format";
import { AdminFeedback, useAdminAction, useAdminResource } from "@/lib/useAdminResource";
import { useAuth } from "@/lib/useAuth";
import type { AdminAccount } from "@/lib/types";

interface UsersPage {
  data: AdminAccount[];
  next_page_token: string | null;
}

function maskEmail(email: string | null): string {
  if (!email) return "no email on file";
  const at = email.indexOf("@");
  if (at <= 0) return email;
  const local = email.slice(0, at);
  const kept = local.slice(0, 2);
  return `${kept}${"•".repeat(Math.max(local.length - 2, 1))}@${email.slice(at + 1)}`;
}

export function AdminUsersView() {
  const { session } = useAuth();
  const [term, setTerm] = useState("");
  const [query, setQuery] = useState("");
  const [pageToken, setPageToken] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const action = useAdminAction();

  const path = pageToken
    ? `/api/admin/users?page_size=10&page_token=${encodeURIComponent(pageToken)}`
    : query
      ? `/api/admin/users?q=${encodeURIComponent(query)}`
      : "/api/admin/users?page_size=10";

  const resource = useAdminResource<UsersPage>(path, () => apiGet<UsersPage>(path));
  const accounts = resource.data?.data ?? [];

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setPageToken(null);
    setQuery(term.trim());
  };

  const changeStatus = async (account: AdminAccount, disabled: boolean) => {
    const ok = await action.run(account.uid, () =>
      apiPost(`/api/admin/users/${account.uid}/status`, { disabled })
    );
    if (ok) resource.reload();
  };

  const revokeSessions = async (account: AdminAccount) => {
    const ok = await action.run(account.uid, () =>
      apiPost(`/api/admin/users/${account.uid}/revoke-sessions`, {})
    );
    if (ok) resource.reload();
  };

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h1 className="admin-title">Users</h1>
          <p className="admin-subtitle">
            Search by exact UID or email. The server returns only the fields needed for support:
            never passwords, tokens, or private keys.
          </p>
        </div>
        <button
          className="btn btn-secondary btn-sm"
          type="button"
          onClick={() => {
            setTerm("");
            setQuery("");
            setPageToken(null);
            resource.reload();
          }}
        >
          <RefreshCcw size={15} />
          Reset
        </button>
      </div>

      <form className="admin-search" onSubmit={submit}>
        <Search size={16} />
        <input
          className="input"
          type="search"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="UID or exact email address"
          aria-label="Search users by UID or email"
          maxLength={128}
        />
        <button className="btn btn-primary btn-sm" type="submit" disabled={resource.busy}>
          Search
        </button>
      </form>

      <AdminFeedback message={action.message} onDismiss={action.clearMessage} />
      {resource.error ? (
        <AdminFeedback message={{ text: resource.error, tone: "error" }} onDismiss={resource.reload} />
      ) : null}

      {!resource.ready ? (
        <div className="admin-loading" role="status">
          Loading accounts…
        </div>
      ) : accounts.length === 0 ? (
        <p className="admin-empty">No accounts match this lookup.</p>
      ) : (
        <>
          <ul className="admin-table">
            {accounts.map((account) => {
              const isSelf = account.uid === session.uid;
              const emailVisible = revealed[account.uid];
              return (
                <li className="admin-table-row" key={account.uid}>
                  <div className="admin-table-main">
                    <div className="admin-table-title">
                      {account.display_name || account.username || "Unnamed account"}
                      {account.disabled ? <span className="admin-pill admin-pill-danger">disabled</span> : null}
                      {isSelf ? <span className="admin-pill">this session</span> : null}
                    </div>
                    <div className="admin-table-meta">
                      <span className="admin-mono">{account.uid}</span>
                      <span>{account.username ? `@${account.username}` : "no username"}</span>
                      <span>
                        {account.email ? (
                          <>
                            {emailVisible ? account.email : maskEmail(account.email)}
                            <button
                              className="icon-btn-inline"
                              type="button"
                              aria-label={emailVisible ? `Hide email for ${account.uid}` : `Reveal email for ${account.uid}`}
                              onClick={() =>
                                setRevealed((current) => ({ ...current, [account.uid]: !current[account.uid] }))
                              }
                            >
                              {emailVisible ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                            {account.email_verified ? "verified" : "unverified"}
                          </>
                        ) : (
                          "no email on file"
                        )}
                      </span>
                      <span>providers: {account.providers.length ? account.providers.join(", ") : "none"}</span>
                      <span>
                        created{" "}
                        {account.created_at
                          ? `${formatTimestamp(account.created_at)} (${relativeTime(account.created_at)})`
                          : "unknown"}
                      </span>
                      <span>
                        last sign-in{" "}
                        {account.last_login_at ? relativeTime(account.last_login_at) : "never recorded"}
                      </span>
                      <span>
                        sessions valid since{" "}
                        {account.sessions_valid_since
                          ? formatTimestamp(account.sessions_valid_since)
                          : "no revocation recorded"}
                      </span>
                    </div>
                  </div>
                  <div className="admin-table-actions">
                    <button
                      className={`btn btn-sm ${account.disabled ? "btn-primary" : "btn-danger"}`}
                      type="button"
                      disabled={isSelf || action.pending === account.uid}
                      onClick={() => void changeStatus(account, !account.disabled)}
                    >
                      {account.disabled ? <ShieldOff size={15} /> : <ShieldX size={15} />}
                      {account.disabled ? "Enable" : "Disable"}
                    </button>
                    <button
                      className="btn btn-secondary btn-sm"
                      type="button"
                      disabled={isSelf || action.pending === account.uid}
                      onClick={() => void revokeSessions(account)}
                    >
                      <RefreshCcw size={15} />
                      Revoke sessions
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="admin-pager">
            <span className="admin-list-meta">
              {query ? `Lookup result for “${query}”` : `Page of ${accounts.length} accounts`}
            </span>
            {resource.data?.next_page_token ? (
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                onClick={() => setPageToken(resource.data?.next_page_token ?? null)}
              >
                Next page
              </button>
            ) : null}
            {pageToken ? (
              <button className="btn btn-secondary btn-sm" type="button" onClick={() => setPageToken(null)}>
                First page
              </button>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
