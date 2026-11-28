"use client";

import Image from "next/image";
import Link from "next/link";
import { Bell, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AvatarMenu } from "@/components/AvatarMenu";
import { NotificationsPopover } from "@/components/NotificationsPopover";
import { useAccount } from "@/lib/useAccount";
import { useAuth } from "@/lib/useAuth";

export function SiteHeader() {
  const { user, ready } = useAuth();
  const { profile, unread } = useAccount();
  const [openPopover, setOpenPopover] = useState<"notifications" | "avatar" | null>(null);
  const scopeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!scopeRef.current?.contains(event.target as Node)) setOpenPopover(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenPopover(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openPopover]);

  const displayName =
    profile?.display_name || user?.displayName || user?.email?.split("@")[0] || "Reader";
  const avatarUrl = profile?.avatar_url || user?.photoURL || "";
  const initials = displayName.slice(0, 2).toUpperCase();

  return (
    <header className="site-header">
      <div className="container site-header-inner">
        <Link className="site-header-brand" href="/" aria-label="Adivo Comic home">
          <Image src="/wordmark.png" alt="Adivo Comic" width={132} height={34} priority />
        </Link>
        <div className="site-header-actions" ref={scopeRef}>
          <Link className="icon-btn icon-btn-plain" href="/search" aria-label="Search">
            <Search size={20} strokeWidth={2} />
            <span className="sr-only">Search</span>
          </Link>
          <div style={{ position: "relative" }}>
            <button
              className="icon-btn icon-btn-plain"
              type="button"
              aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
              aria-expanded={openPopover === "notifications"}
              onClick={() =>
                setOpenPopover(openPopover === "notifications" ? null : "notifications")
              }
            >
              <Bell size={20} strokeWidth={2} />
              {unread > 0 ? (
                <span className="bell-badge" aria-hidden="true">
                  {unread > 9 ? "9+" : unread}
                </span>
              ) : null}
            </button>
            {openPopover === "notifications" ? (
              <NotificationsPopover onNavigate={() => setOpenPopover(null)} />
            ) : null}
          </div>
          <div style={{ position: "relative" }}>
            <button
              className="avatar-btn"
              type="button"
              aria-label="Account menu"
              aria-expanded={openPopover === "avatar"}
              onClick={() => setOpenPopover(openPopover === "avatar" ? null : "avatar")}
            >
              {avatarUrl ? (
                <Image
                  src={avatarUrl}
                  alt=""
                  width={34}
                  height={34}
                  referrerPolicy="no-referrer"
                  unoptimized
                />
              ) : ready ? (
                initials
              ) : (
                ""
              )}
            </button>
            {openPopover === "avatar" ? <AvatarMenu onNavigate={() => setOpenPopover(null)} /> : null}
          </div>
        </div>
      </div>
    </header>
  );
}
