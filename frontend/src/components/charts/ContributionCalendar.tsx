"use client";

import { cn } from "@/lib/utils";

export interface CalendarDay {
  /** `YYYY-MM-DD` (local calendar day). */
  date: string;
  value: number;
  /** Optional extra detail shown in the cell tooltip, e.g. an in/out split. */
  meta?: string;
}

export interface CalendarCell {
  key: string;
  value: number;
  /** `0..4` for a magnitude ramp, or `-4..4` in signed (diverging) mode. */
  level: number;
  inRange: boolean;
  meta?: string;
}

export interface CalendarWeek {
  monthLabel: string | null;
  cells: CalendarCell[];
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAY_LABELS = ["", "Mon", "", "Wed", "", "Fri", ""];

const PALETTES = {
  emerald: [
    "bg-slate-100 dark:bg-slate-800",
    "bg-emerald-200 dark:bg-emerald-900",
    "bg-emerald-300 dark:bg-emerald-700",
    "bg-emerald-500 dark:bg-emerald-500",
    "bg-emerald-700 dark:bg-emerald-300",
  ],
  rose: [
    "bg-slate-100 dark:bg-slate-800",
    "bg-rose-200 dark:bg-rose-900",
    "bg-rose-300 dark:bg-rose-700",
    "bg-rose-500 dark:bg-rose-500",
    "bg-rose-700 dark:bg-rose-300",
  ],
  indigo: [
    "bg-slate-100 dark:bg-slate-800",
    "bg-indigo-200 dark:bg-indigo-900",
    "bg-indigo-300 dark:bg-indigo-700",
    "bg-indigo-500 dark:bg-indigo-500",
    "bg-indigo-700 dark:bg-indigo-300",
  ],
  amber: [
    "bg-slate-100 dark:bg-slate-800",
    "bg-amber-200 dark:bg-amber-900",
    "bg-amber-300 dark:bg-amber-700",
    "bg-amber-500 dark:bg-amber-500",
    "bg-amber-700 dark:bg-amber-300",
  ],
} as const;

export type CalendarColor = keyof typeof PALETTES;

/**
 * Diverging ramp for signed series (net cash flow): rose for a loss, slate for
 * no change, emerald for a gain, with intensity by magnitude on both sides.
 */
const SIGNED_PALETTE: Record<number, string> = {
  [-4]: "bg-rose-700 dark:bg-rose-300",
  [-3]: "bg-rose-500 dark:bg-rose-500",
  [-2]: "bg-rose-300 dark:bg-rose-700",
  [-1]: "bg-rose-200 dark:bg-rose-900",
  0: "bg-slate-100 dark:bg-slate-800",
  1: "bg-emerald-200 dark:bg-emerald-900",
  2: "bg-emerald-300 dark:bg-emerald-700",
  3: "bg-emerald-500 dark:bg-emerald-500",
  4: "bg-emerald-700 dark:bg-emerald-300",
};

export const SIGNED_LEGEND_LEVELS = [-4, -3, -2, -1, 0, 1, 2, 3, 4] as const;

export function parseDateKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year || 1970, (month || 1) - 1, day || 1);
}

export function toDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function levelFor(value: number, thresholds: number[]): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0) return 0;
  if (value <= thresholds[0]) return 1;
  if (value <= thresholds[1]) return 2;
  if (value <= thresholds[2]) return 3;
  return 4;
}

/**
 * Lay days out as GitHub/GitLab-style columns of weeks (Sunday-first). Days
 * outside `start..end` pad the first and last weeks and render as empty cells.
 *
 * Without `signed`, levels use a `0..4` magnitude ramp scaled to the non-zero
 * values. With `signed`, levels become `-4..4` on a symmetric scale around zero
 * so a gain and a loss of equal size shade equally dark.
 */
export function buildCalendarWeeks(
  days: CalendarDay[],
  start: string,
  end: string,
  options: { signed?: boolean } = {},
): CalendarWeek[] {
  const byDate = new Map<string, { value: number; meta?: string }>();
  for (const day of days) {
    if (day.date < start || day.date > end) continue;
    const current = byDate.get(day.date);
    byDate.set(day.date, {
      value: (current?.value ?? 0) + day.value,
      meta: current?.meta ?? day.meta,
    });
  }

  const values = [...byDate.values()].map((entry) => entry.value);
  const signed = options.signed ?? false;
  const thresholds = signed
    ? signedThresholds(values)
    : magnitudeThresholds(values);

  const endDate = parseDateKey(end);
  const cursor = parseDateKey(start);
  cursor.setDate(cursor.getDate() - cursor.getDay());

  const weeks: CalendarWeek[] = [];
  let lastLabeled = "";
  while (cursor <= endDate) {
    const cells: CalendarCell[] = [];
    for (let index = 0; index < 7; index += 1) {
      const key = toDateKey(cursor);
      const inRange = key >= start && key <= end;
      const day = inRange ? byDate.get(key) : undefined;
      const value = day?.value ?? 0;
      const level = !inRange
        ? 0
        : signed
          ? Math.sign(value) * levelFor(Math.abs(value), thresholds)
          : levelFor(value, thresholds);
      cells.push({ key, value, level, inRange, meta: day?.meta });
      cursor.setDate(cursor.getDate() + 1);
    }

    let monthLabel: string | null = null;
    for (const cell of cells) {
      if (!cell.inRange) continue;
      const day = parseDateKey(cell.key);
      if (day.getDate() <= 7) {
        const label = MONTHS_SHORT[day.getMonth()];
        if (label !== lastLabeled) {
          monthLabel = label;
          lastLabeled = label;
        }
        break;
      }
    }
    if (!monthLabel) {
      const first = cells.find((cell) => cell.inRange);
      if (first) {
        const label = MONTHS_SHORT[parseDateKey(first.key).getMonth()];
        if (label !== lastLabeled) {
          monthLabel = label;
          lastLabeled = label;
        }
      }
    }

    weeks.push({ monthLabel, cells });
  }

  return weeks;
}

function magnitudeThresholds(values: number[]): number[] {
  const nonZero = values.filter((value) => value > 0).sort((a, b) => a - b);
  if (nonZero.length === 0 || nonZero[0] === nonZero[nonZero.length - 1]) {
    return [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  }
  const quantile = (q: number): number =>
    nonZero[Math.min(nonZero.length - 1, Math.floor(q * (nonZero.length - 1)))];
  return [quantile(0.25), quantile(0.5), quantile(0.75)];
}

function signedThresholds(values: number[]): number[] {
  const max = Math.max(0, ...values.map((value) => Math.abs(value)));
  if (max === 0) {
    return [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  }
  return [max * 0.25, max * 0.5, max * 0.75];
}

export function ContributionCalendar({
  days,
  start,
  end,
  color = "emerald",
  signed = false,
  metricLabel = "activity",
  valueFormat = (value: number) => String(value),
  selectedDate = null,
  onSelectDay,
}: {
  days: CalendarDay[];
  start: string;
  end: string;
  color?: CalendarColor;
  signed?: boolean;
  metricLabel?: string;
  valueFormat?: (value: number) => string;
  selectedDate?: string | null;
  onSelectDay?: (date: string) => void;
}): JSX.Element {
  const weeks = buildCalendarWeeks(days, start, end, { signed });
  if (weeks.length === 0) {
    return <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">No days to show.</p>;
  }
  const palette = PALETTES[color];

  const cellLabel = (value: number, meta?: string): string =>
    meta ? `${valueFormat(value)} (${meta})` : valueFormat(value);

  return (
    <div className="w-full">
      <div className="overflow-x-auto pb-1">
        <div className="inline-flex flex-col gap-[3px]">
          <div className="flex gap-[3px] pl-8">
            {weeks.map((week, index) => (
              <div
                key={`label-${index}`}
                className="w-[11px] shrink-0 whitespace-nowrap text-[10px] leading-[11px] text-slate-400 dark:text-slate-500"
              >
                {week.monthLabel ?? ""}
              </div>
            ))}
          </div>
          <div className="flex gap-[3px]">
            <div className="flex w-8 shrink-0 flex-col gap-[3px]">
              {WEEKDAY_LABELS.map((label, index) => (
                <div
                  key={`weekday-${index}`}
                  className="h-[11px] w-8 text-[10px] leading-[11px] text-slate-400 dark:text-slate-500"
                >
                  {label}
                </div>
              ))}
            </div>
            {weeks.map((week, index) => (
              <div key={`week-${index}`} className="flex shrink-0 flex-col gap-[3px]">
                {week.cells.map((cell) => {
                  const label = `${cell.key}: ${cellLabel(cell.value, cell.meta)}`;
                  const cellClass = cn(
                    "h-[11px] w-[11px] rounded-[2px]",
                    !cell.inRange
                      ? "bg-transparent"
                      : signed
                        ? SIGNED_PALETTE[cell.level]
                        : palette[cell.level],
                    cell.inRange &&
                      cell.key === selectedDate &&
                      "ring-2 ring-indigo-500 dark:ring-indigo-400",
                  );
                  if (!onSelectDay || !cell.inRange) {
                    return <div key={cell.key} title={label} aria-label={label} className={cellClass} />;
                  }
                  return (
                    <button
                      key={cell.key}
                      type="button"
                      title={label}
                      aria-label={label}
                      aria-pressed={cell.key === selectedDate}
                      onClick={() => onSelectDay(cell.key)}
                      className={cn(
                        cellClass,
                        "cursor-pointer border-0 p-0 transition hover:ring-2 hover:ring-indigo-300 dark:hover:ring-indigo-600",
                      )}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
        <span className="mr-1">{metricLabel}</span>
        {signed ? (
          <>
            <span>Loss</span>
            {SIGNED_LEGEND_LEVELS.map((level) => (
              <span
                key={`legend-${level}`}
                className={cn("h-[11px] w-[11px] rounded-[2px]", SIGNED_PALETTE[level])}
              />
            ))}
            <span>Gain</span>
          </>
        ) : (
          <>
            <span>Less</span>
            {palette.map((className, index) => (
              <span key={`legend-${index}`} className={cn("h-[11px] w-[11px] rounded-[2px]", className)} />
            ))}
            <span>More</span>
          </>
        )}
      </div>
    </div>
  );
}
