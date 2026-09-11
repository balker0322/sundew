"use client";

import { cn } from "@/lib/utils";

export function SmallBalanceToggle({
  shown,
  onToggle,
}: {
  shown: boolean;
  onToggle: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={shown}
      className={cn(
        "shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition",
        shown
          ? "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/10 dark:text-indigo-300"
          : "border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:text-slate-200",
      )}
    >
      {shown ? "Hide small balances" : "Show small balances"}
    </button>
  );
}
