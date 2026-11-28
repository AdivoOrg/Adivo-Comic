"use client";

import Link from "next/link";
import { BookMarked, LogOut, Settings, ShieldCheck, UserRound } from "lucide-react";
import { useAccount } from "@/lib/useAccount";
import { useAuth } from "@/lib/useAuth";

interface AvatarMenuProps {
  onNavigate: () => void;
}

export function AvatarMenu({ onNavigate }: AvatarMenuProps) {
  const { user, session, ready, signOutUser } = useAuth();
  const { profile } = useAccount();
  const heading = profile?.display_name || user?.displayName || user?.email || "Guest";
  const subheading = profile ? `@${profile.username}` : user?.email ?? "";

  return (
    <div className="popover" role="menu" aria-label="Account">
      <div className="popover-head">
        <span className="popover-identity">
          <span className="popover-identity-name">{heading}</span>
          {subheading ? <span className="popover-identity-handle">{subheading}</span> : null}
        </span>
      </div>
      {!ready ? null : user ? (
        <>
          <Link className="popover-item" href="/profile" onClick={onNavigate} role="menuitem">
            <UserRound size={17} />
            Profile
          </Link>
          <Link className="popover-item" href="/library" onClick={onNavigate} role="menuitem">
            <BookMarked size={17} />
            Library
          </Link>
          <Link className="popover-item" href="/settings" onClick={onNavigate} role="menuitem">
            <Settings size={17} />
            Settings
          </Link>
          {session.role === "admin" ? (
            <Link className="popover-item" href="/admin" onClick={onNavigate} role="menuitem">
              <ShieldCheck size={17} />
              Admin Console
            </Link>
          ) : null}
          <div className="popover-divider" />
          <button
            className="popover-item"
            type="button"
            role="menuitem"
            onClick={() => {
              onNavigate();
              void signOutUser();
            }}
          >
            <LogOut size={17} />
            Sign out
          </button>
        </>
      ) : (
        <Link className="popover-item" href="/auth" onClick={onNavigate} role="menuitem">
          <UserRound size={17} />
          Sign in or create account
        </Link>
      )}
    </div>
  );
}
