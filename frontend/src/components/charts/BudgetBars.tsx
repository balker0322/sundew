import type { BudgetTotal } from "@/lib/types";
import { cn, formatMoney } from "@/lib/utils";

const barColor = {
  emerald: "bg-emerald-50 dark:bg-emerald-500/100",
  rose: "bg-rose-50 dark:bg-rose-500/100",
} as const;

export function BudgetBars({
  data,
  color = "emerald",
  emptyLabel = "No activity yet",
}: {
  data: BudgetTotal[];
  color?: keyof typeof barColor;
  emptyLabel?: string;
}): JSX.Element {
  const maximum = Math.max(0, ...data.map((entry) => Number.parseFloat(entry.total)));

  if (data.length === 0) {
    return <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">{emptyLabel}</p>;
  }

  return (
    <ul className="space-y-3">
      {data.map((entry) => {
        const width = maximum > 0 ? (Number.parseFloat(entry.total) / maximum) * 100 : 0;
        return (
          <li key={entry.id}>
            <div className="mb-1 flex items-center justify-between text-sm">
              <span className="truncate pr-2 font-medium text-slate-700 dark:text-slate-300">{entry.name}</span>
              <span className="tabular-nums text-slate-500 dark:text-slate-400">{formatMoney(entry.total)}</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className={cn("h-full rounded-full transition-all", barColor[color])}
                style={{ width: `${Math.max(width, width > 0 ? 2 : 0)}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
