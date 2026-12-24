"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/components/theme-provider";
import { BrandLockup } from "@/components/brand";
import { cn } from "@/lib/utils";

function Icon({ path, className }: { path: string; className?: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("h-[18px] w-[18px]", className)}
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

const ADMIN_ITEM = {
  href: "/admin",
  label: "Admin",
  icon: "M12 3l7 3v5c0 4.4-2.8 8.1-7 10-4.2-1.9-7-5.6-7-10V6l7-3zM9.5 12l1.8 1.8 3.5-3.6",
};

const NAV = [
  {
    label: "Start here",
    items: [
      { href: "/", label: "Overview", icon: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" },
      { href: "/entries", label: "Entries", icon: "M5 7h14M5 12h14M5 17h9" },
    ],
  },
  {
    label: "Books",
    items: [
      { href: "/locations", label: "Locations", icon: "M12 21s-6.5-5.2-6.5-10.5a6.5 6.5 0 1 1 13 0C18.5 15.8 12 21 12 21zM12 13.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" },
      { href: "/budgets", label: "Budgets", icon: "M4 7h16v12H4zM4 11h16M9 7V4h6v3" },
      { href: "/holdings", label: "Holdings", icon: "M12 3v18M5 8l7-5 7 5M5 8v8l7 5 7-5V8" },
    ],
  },
  {
    label: "Insights",
    items: [
      { href: "/reports/expenses", label: "Expenses", icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
      { href: "/reports/net-worth", label: "Net worth", icon: "M3 17l6-6 4 4 8-8M21 7v5h-5" },
      { href: "/catalog", label: "Catalog", icon: "M4 5h6v6H4zM14 5h6v6h-6zM4 13h6v6H4zM14 13h6v6h-6z" },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/settings/commodities", label: "Commodities", icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l4 2" },
      { href: "/settings", label: "Settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" },
    ],
  },
];

function NavLinks({ onNavigate }: { onNavigate?: () => void }): JSX.Element {
  const pathname = usePathname();
  const { user } = useAuth();
  const groups = user?.is_admin
    ? [...NAV, { label: "Administration", items: [ADMIN_ITEM] }]
    : NAV;
  const activeHref = groups
    .flatMap((group) => group.items)
    .map((item) => item.href)
    .filter((href) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];

  return (
    <nav className="flex-1 space-y-7 overflow-y-auto px-4 py-5">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="px-3 pb-2 text-[11px] font-medium text-side-faint">{group.label}</p>
          <ul className="space-y-1">
            {group.items.map((item) => {
              const active = item.href === activeHref;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                      active
                        ? "bg-side-2 text-side-ink"
                        : "text-side-soft hover:bg-side-2/60 hover:text-side-ink",
                    )}
                    aria-current={active ? "page" : undefined}
                  >
                    {active ? (
                      <span className="absolute -left-4 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-dew" />
                    ) : null}
                    <Icon
                      path={item.icon}
                      className={cn(
                        "transition-colors",
                        active ? "text-dew" : "text-side-faint group-hover:text-side-soft",
                      )}
                    />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function SidebarFooter(): JSX.Element {
  const { user, logout } = useAuth();
  const { resolvedDark, setTheme } = useTheme();
  const initial = (user?.email ?? "?").charAt(0).toUpperCase();

  return (
    <div className="border-t border-side-line/70 p-4">
      <div className="flex items-center gap-3 rounded-2xl bg-side-2/60 p-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-dew/20 font-display text-base font-semibold text-dew">
          {initial}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-side-ink">{user?.email}</p>
          <button
            onClick={logout}
            className="text-xs font-medium text-side-faint transition hover:text-down"
          >
            Sign out
          </button>
        </div>
        <button
          onClick={() => setTheme(resolvedDark ? "light" : "dark")}
          className="rounded-full p-2 text-side-soft transition hover:bg-side-line/60 hover:text-side-ink"
          aria-label={resolvedDark ? "Switch to light mode" : "Switch to dark mode"}
          title={resolvedDark ? "Switch to light mode" : "Switch to dark mode"}
        >
          {resolvedDark ? (
            <Icon path="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />
          ) : (
            <Icon path="M12 4V2M12 22v-2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z" />
          )}
        </button>
      </div>
    </div>
  );
}

function SidebarBody({ onNavigate }: { onNavigate?: () => void }): JSX.Element {
  return (
    <>
      <div className="flex h-20 items-center px-6">
        <Link href="/" className="flex items-center" onClick={onNavigate} aria-label="Sundew home">
          <BrandLockup
            markClassName="h-8 w-8 text-dew"
            wordmarkClassName="text-side-ink text-[1.65rem]"
            tagline="personal finance"
            className="text-side-ink"
          />
        </Link>
      </div>
      <NavLinks onNavigate={onNavigate} />
      <SidebarFooter />
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }): JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  return (
    <div className="min-h-screen bg-canvas">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[17rem] flex-col border-r border-side-line/70 bg-side lg:flex">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-gradient-to-b from-dew/[0.07] to-transparent" />
        <SidebarBody />
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-side-line/70 bg-side px-4 lg:hidden">
        <Link href="/" className="flex items-center" aria-label="Sundew home">
          <BrandLockup markClassName="h-7 w-7 text-dew" wordmarkClassName="text-side-ink text-[1.4rem]" />
        </Link>
        <button
          onClick={() => setMenuOpen(true)}
          className="rounded-full p-2 text-side-soft transition hover:bg-side-2 hover:text-side-ink"
          aria-label="Open navigation"
        >
          <Icon path="M4 7h16M4 12h16M4 17h16" />
        </button>
      </header>

      {/* Mobile drawer */}
      {menuOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <button
            className="absolute inset-0 bg-[#060E0B]/70 backdrop-blur-sm"
            onClick={() => setMenuOpen(false)}
            aria-label="Close navigation"
          />
          <div className="absolute inset-y-0 left-0 flex w-[18rem] max-w-[86%] flex-col bg-side shadow-2xl">
            <SidebarBody onNavigate={() => setMenuOpen(false)} />
          </div>
        </div>
      ) : null}

      {/* Main content */}
      <div className="lg:pl-[17rem]">
        <main className="mx-auto max-w-[78rem] px-4 py-7 sm:px-7 lg:px-11 lg:py-10">{children}</main>
      </div>
    </div>
  );
}
