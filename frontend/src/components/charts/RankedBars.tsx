import { cn, formatMoney } from "@/lib/utils";

export interface RankedBarEntry {
  id: string;
  name: string;
  amount: number;
}

const BAR_COLOR = {
  indigo: "bg-brand",
  emerald: "bg-up",
  down: "bg-down",
  rose: "bg-down",
  amber: "bg-dew",
  dew: "bg-dew",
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
    return <p className="py-8 text-center text-sm text-ink-muted">{emptyLabel}</p>;
  }

  const maximum = Math.max(0, ...data.map((entry) => Math.abs(entry.amount)));

  return (
    <ul className="space-y-3.5">
      {data.map((entry) => {
        const width = maximum > 0 ? (Math.abs(entry.amount) / maximum) * 100 : 0;
        const negative = signed && entry.amount < 0;
        return (
          <li key={entry.id}>
            <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
              <span className="truncate font-medium text-ink-soft">{entry.name}</span>
              <span
                className={cn(
                  "shrink-0 tabular-nums",
                  negative ? "text-down" : signed && entry.amount > 0 ? "text-up" : "text-ink-muted",
                )}
              >
                {formatMoney(entry.amount)}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2">
              <div
                className={cn("h-full rounded-full transition-all", negative ? "bg-down" : BAR_COLOR[color])}
                style={{ width: `${Math.max(width, width > 0 ? 2 : 0)}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
