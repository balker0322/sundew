import { formatMonthLabel, formatMoney } from "@/lib/utils";

interface TooltipEntry {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
  payload?: { fill?: string };
}

interface ChartTooltipProps {
  active?: boolean;
  label?: string | number;
  payload?: TooltipEntry[];
  /** Overrides the default currency formatting of each value. */
  formatter?: (value: number | string) => string;
}

/** Shared, dark-mode aware tooltip used across the dashboard charts. */
export function ChartTooltip({ active, label, payload, formatter }: ChartTooltipProps): JSX.Element | null {
  if (!active || !payload || payload.length === 0) return null;
  const heading = typeof label === "string" ? formatMonthLabel(label) : label;
  const format = formatter ?? formatMoney;

  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-800">
      {heading !== undefined && heading !== null ? (
        <p className="mb-1.5 font-semibold text-slate-700 dark:text-slate-200">{heading}</p>
      ) : null}
      <ul className="space-y-1">
        {payload.map((entry, index) => (
          <li key={`${entry.dataKey ?? entry.name ?? index}`} className="flex items-center gap-2">
            <span
              className="inline-block h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: entry.color ?? entry.payload?.fill }}
            />
            <span className="text-slate-500 dark:text-slate-400">{entry.name}</span>
            <span className="ml-auto pl-3 font-semibold tabular-nums text-slate-800 dark:text-slate-100">
              {format(entry.value ?? 0)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
