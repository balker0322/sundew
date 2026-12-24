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

/** Shared, theme-aware tooltip used across the dashboard charts. */
export function ChartTooltip({ active, label, payload, formatter }: ChartTooltipProps): JSX.Element | null {
  if (!active || !payload || payload.length === 0) return null;
  const heading = typeof label === "string" ? formatMonthLabel(label) : label;
  const format = formatter ?? formatMoney;

  return (
    <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5 text-xs shadow-bog-lift">
      {heading !== undefined && heading !== null ? (
        <p className="mb-1.5 font-display text-sm font-semibold text-ink">{heading}</p>
      ) : null}
      <ul className="space-y-1">
        {payload.map((entry, index) => (
          <li key={`${entry.dataKey ?? entry.name ?? index}`} className="flex items-center gap-2">
            <span
              className="inline-block h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: entry.color ?? entry.payload?.fill }}
            />
            <span className="text-ink-muted">{entry.name}</span>
            <span className="ml-auto pl-4 font-semibold tabular-nums text-ink">
              {format(entry.value ?? 0)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
