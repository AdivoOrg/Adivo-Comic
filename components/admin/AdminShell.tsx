"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Flag,
  LayoutDashboard,
  Megaphone,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Users,
  X
} from "lucide-react";
import { useAuth } from "@/lib/useAuth";

const NAV = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/announcements", label: "Announcements", icon: Megaphone },
  { href: "/admin/curation", label: "Home curation", icon: Sparkles },
  { href: "/admin/moderation", label: "Moderation", icon: Flag },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText }
];

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { session, ready } = useAuth();

  if (!ready) {
    return (
      <div className="admin-guard" role="status">
        <p>Checking admin access…</p>
      </div>
    );
  }

  if (session.role !== "admin") {
    return (
      <div className="admin-guard">
        <ShieldCheck size={30} strokeWidth={1.7} />
        <h2>Admin Console</h2>
        <p>
          This area is restricted to the single account designated by the server. Your current
          session does not have admin privileges, and every admin request is verified server-side
          against the configured admin UID.
        </p>
        <Link className="btn btn-primary" href="/">
          Back to Adivo Comic
        </Link>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <div className="admin-header-inner">
          <Link className="admin-brand" href="/admin">
            <Image src="/wordmark.png" alt="Adivo Comic" width={116} height={30} />
            <span className="admin-brand-tag">Admin</span>
          </Link>
          <nav className="admin-nav" aria-label="Admin console">
            {NAV.map((item) => {
              const active =
                item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  className="admin-nav-link"
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                >
                  <item.icon size={17} strokeWidth={1.8} />
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <Link className="admin-exit" href="/">
            <X size={17} />
            Exit console
          </Link>
        </div>
      </header>
      <main className="admin-main">
        <div className="container">{children}</div>
      </main>
    </div>
  );
}
