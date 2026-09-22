"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/components/theme-provider";
import { cn } from "@/lib/utils";

function Icon({ path, className }: { path: string; className?: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("h-[18px] w-[18px]", className)}
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

const NAV = [
  { label: "Main", items: [
    { href: "/", label: "Overview", icon: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" },
    { href: "/entries", label: "Entries", icon: "M7 7h13M7 12h13M7 17h13M3 7h.01M3 12h.01M3 17h.01" },
  ]},
  { label: "Ledger", items: [
    { href: "/locations", label: "Locations", icon: "M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" },
    { href: "/budgets", label: "Budgets", icon: "M3 7h18v13H3zM3 11h18M8 7V4h8v3" },
    { href: "/holdings", label: "Holdings", icon: "M12 3v18M5 8l7-5 7 5M5 8v8l7 5 7-5V8" },
  ]},
  { label: "Insights", items: [
    { href: "/reports/expenses", label: "Expenses", icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
    { href: "/reports/net-worth", label: "Net worth", icon: "M3 17l6-6 4 4 8-8M21 7v5h-5" },
    { href: "/catalog", label: "Catalog", icon: "M4 5h6v6H4zM14 5h6v6h-6zM4 13h6v6H4zM14 13h6v6h-6z" },
  ]},
  { label: "Account", items: [
    { href: "/settings/commodities", label: "Commodities", icon: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4v8l6 3" },
    { href: "/settings", label: "Settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.08-1l2.2-1.7-2-3.4-2.6 1a7 7 0 0 0-1.7-1L14.6 3h-4l-.3 2.9a7 7 0 0 0-1.7 1l-2.6-1-2 3.4L6.1 11a7 7 0 0 0 0 2l-2.2 1.7 2 3.4 2.6-1a7 7 0 0 0 1.7 1l.3 2.9h4l.3-2.9a7 7 0 0 0 1.7-1l2.6 1 2-3.4-2.2-1.7c.05-.3.08-.7.08-1z" },
  ]},
];

function NavLinks({ onNavigate }: { onNavigate?: () => void }): JSX.Element {
  const pathname = usePathname();
  // Highlight only the most specific matching item, so a parent route such as
  // /settings is not also marked active while on /settings/commodities.
  const activeHref = NAV.flatMap((group) => group.items)
    .map((item) => item.href)
    .filter((href) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];
  return (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {NAV.map((group) => (
        <div key={group.label}>
          <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {group.label}
          </p>
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const active = item.href === activeHref;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition",
                      active
                        ? "bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100",
                    )}
                    aria-current={active ? "page" : undefined}
                  >
                    <Icon path={item.icon} className={active ? "text-indigo-600 dark:text-indigo-400" : undefined} />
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
  const { theme, resolvedDark, setTheme } = useTheme();
  const initial = (user?.email ?? "?").charAt(0).toUpperCase();

  return (
    <div className="border-t border-slate-200 p-3 dark:border-slate-800">
      <div className="flex items-center gap-3 rounded-lg px-2 py-1.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-semibold text-white">
          {initial}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">{user?.email}</p>
          <button
            onClick={logout}
            className="text-xs font-medium text-slate-500 transition hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
          >
            Sign out
          </button>
        </div>
        <button
          onClick={() => setTheme(resolvedDark ? "light" : "dark")}
          className="rounded-md p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          aria-label={resolvedDark ? "Switch to light mode" : "Switch to dark mode"}
          title={resolvedDark ? "Switch to light mode" : "Switch to dark mode"}
        >
          {resolvedDark ? (
            <Icon path="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
          ) : (
            <Icon path="M12 3v1M12 20v1M4.2 4.2l.7.7M19.1 19.1l.7.7M3 12h1M20 12h1M4.2 19.8l.7-.7M19.1 4.9l.7-.7M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z" />
          )}
        </button>
      </div>
    </div>
  );
}

function SidebarBody({ onNavigate }: { onNavigate?: () => void }): JSX.Element {
  return (
    <>
      <div className="flex h-16 items-center px-6">
        <Link href="/" className="flex items-center gap-2" onClick={onNavigate}>
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-sm font-bold text-white">
            L
          </span>
          <span className="text-base font-bold text-slate-900 dark:text-white">Ledger</span>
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
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-white lg:flex dark:border-slate-800 dark:bg-slate-900">
        <SidebarBody />
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:hidden dark:border-slate-800 dark:bg-slate-900/90">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-sm font-bold text-white">
            L
          </span>
          <span className="text-base font-bold text-slate-900 dark:text-white">Ledger</span>
        </Link>
        <button
          onClick={() => setMenuOpen(true)}
          className="rounded-md p-2 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          aria-label="Open navigation"
        >
          <Icon path="M3 6h18M3 12h18M3 18h18" />
        </button>
      </header>

      {/* Mobile drawer */}
      {menuOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <button
            className="absolute inset-0 bg-slate-900/60"
            onClick={() => setMenuOpen(false)}
            aria-label="Close navigation"
          />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col bg-white shadow-xl dark:bg-slate-900">
            <SidebarBody onNavigate={() => setMenuOpen(false)} />
          </div>
        </div>
      ) : null}

      {/* Main content */}
      <div className="lg:pl-64">
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-10">{children}</main>
      </div>
    </div>
  );
}
