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
        "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        shown
          ? "border-dew/50 bg-dew-soft text-dew-deep"
          : "border-line-strong text-ink-muted hover:border-ink-muted/50 hover:text-ink",
      )}
    >
      {shown ? "Hide small balances" : "Show small balances"}
    </button>
  );
}
