import { cn, formatMoney } from "@/lib/utils";

export interface RankedBarEntry {
  id: string;
  name: string;
  amount: number;
}

const BAR_COLOR = {
  indigo: "bg-indigo-500",
  emerald: "bg-emerald-500",
  rose: "bg-rose-500",
  amber: "bg-amber-500",
} as const;

export function RankedBars({
  data,
  color = "indigo",
  emptyLabel = "No activity yet.",
  signed = false,
}: {
  data: RankedBarEntry[];
  color?: keyof typeof BAR_COLOR;
  emptyLabel?: string;
  signed?: boolean;
}): JSX.Element {
  if (data.length === 0) {
    return <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">{emptyLabel}</p>;
  }

  const maximum = Math.max(0, ...data.map((entry) => Math.abs(entry.amount)));

  return (
    <ul className="space-y-3">
      {data.map((entry) => {
        const width = maximum > 0 ? (Math.abs(entry.amount) / maximum) * 100 : 0;
        const negative = signed && entry.amount < 0;
        return (
          <li key={entry.id}>
            <div className="mb-1 flex items-center justify-between gap-3 text-sm">
              <span className="truncate font-medium text-slate-700 dark:text-slate-300">{entry.name}</span>
              <span
                className={cn(
                  "shrink-0 tabular-nums",
                  signed && entry.amount < 0
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-slate-500 dark:text-slate-400",
                )}
              >
                {formatMoney(entry.amount)}
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className={cn("h-full rounded-full transition-all", negative ? BAR_COLOR.rose : BAR_COLOR[color])}
                style={{ width: `${Math.max(width, width > 0 ? 2 : 0)}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
