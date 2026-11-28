"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookMarked, Compass, House, MessageSquare, UserRound } from "lucide-react";

const ITEMS = [
  { href: "/", label: "Home", icon: House },
  { href: "/explore", label: "Explore", icon: Compass },
  { href: "/community", label: "Community", icon: MessageSquare },
  { href: "/library", label: "Library", icon: BookMarked },
  { href: "/profile", label: "Profile", icon: UserRound }
];

export function FloatingNav() {
  const pathname = usePathname();
  return (
    <nav className="floating-nav" aria-label="Primary">
      {ITEMS.map((item) => {
        const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        const Icon = item.icon;
        return (
          <Link key={item.href} className="floating-nav-item" href={item.href} data-active={active} aria-current={active ? "page" : undefined}>
            <Icon size={20} strokeWidth={2} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
