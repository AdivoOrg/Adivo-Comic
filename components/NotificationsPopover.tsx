"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { BellOff, CheckCheck } from "lucide-react";
import { relativeTime } from "@/lib/format";
import { useAccount } from "@/lib/useAccount";
import { useAuth } from "@/lib/useAuth";

interface NotificationsPopoverProps {
  onNavigate: () => void;
}

export function NotificationsPopover({ onNavigate }: NotificationsPopoverProps) {
  const { user, ready } = useAuth();
  const { notifications, notificationsLoaded, unread, reloadNotifications, markNotificationsRead } =
    useAccount();
  const router = useRouter();

  useEffect(() => {
    if (!user || !ready) return;
    void reloadNotifications();
  }, [user, ready, reloadNotifications]);

  const open = (id: string, link: string | null) => {
    void markNotificationsRead([id], false);
    onNavigate();
    if (link) router.push(link);
  };

  return (
    <div className="popover popover-wide" role="dialog" aria-label="Notifications">
      <div className="popover-head popover-head-row">
        <span>
          Notifications
          {unread > 0 ? <span className="count-badge">{unread}</span> : null}
        </span>
        {unread > 0 ? (
          <button
            className="popover-action"
            type="button"
            onClick={() => void markNotificationsRead([], true)}
          >
            <CheckCheck size={15} style={{ marginRight: 5, verticalAlign: -2 }} />
            Mark all read
          </button>
        ) : null}
      </div>
      {!ready ? (
        <div className="popover-empty">Loading…</div>
      ) : !user ? (
        <div className="popover-empty">
          <Link className="auth-link" href="/auth" onClick={onNavigate}>
            Sign in
          </Link>{" "}
          to see announcements and account activity.
        </div>
      ) : !notificationsLoaded ? (
        <div className="popover-empty">Loading notifications…</div>
      ) : notifications.length === 0 ? (
        <div className="popover-empty">
          <BellOff size={18} style={{ marginBottom: 6 }} />
          <div>No notifications yet.</div>
        </div>
      ) : (
        <ul className="notification-list">
          {notifications.map((item) => (
            <li key={item.id}>
              <button
                className="notification-item"
                type="button"
                data-unread={!item.read}
                onClick={() => open(item.id, item.link)}
              >
                <span className="notification-dot" aria-hidden="true" />
                <span className="notification-body">
                  <span className="notification-text">{item.body}</span>
                  <span className="notification-time">{relativeTime(item.created_at)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
