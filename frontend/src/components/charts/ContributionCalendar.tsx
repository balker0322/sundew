"use client";

import { cn } from "@/lib/utils";

export interface CalendarDay {
  /** `YYYY-MM-DD` (local calendar day). */
  date: string;
  value: number;
}

export interface CalendarCell {
  key: string;
  value: number;
  level: 0 | 1 | 2 | 3 | 4;
  inRange: boolean;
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
 */
export function buildCalendarWeeks(days: CalendarDay[], start: string, end: string): CalendarWeek[] {
  const byDate = new Map<string, number>();
  for (const day of days) {
    if (day.date < start || day.date > end) continue;
    byDate.set(day.date, (byDate.get(day.date) ?? 0) + day.value);
  }

  const nonZero = [...byDate.values()].filter((value) => value > 0).sort((a, b) => a - b);
  const quantile = (q: number): number => {
    if (nonZero.length === 0) return 0;
    return nonZero[Math.min(nonZero.length - 1, Math.floor(q * (nonZero.length - 1)))];
  };
  const thresholds =
    nonZero.length === 0 || nonZero[0] === nonZero[nonZero.length - 1]
      ? [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
      : [quantile(0.25), quantile(0.5), quantile(0.75)];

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
      const value = inRange ? byDate.get(key) ?? 0 : 0;
      cells.push({ key, value, level: inRange ? levelFor(value, thresholds) : 0, inRange });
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

export function ContributionCalendar({
  days,
  start,
  end,
  color = "emerald",
  metricLabel = "activity",
  valueFormat = (value: number) => String(value),
}: {
  days: CalendarDay[];
  start: string;
  end: string;
  color?: CalendarColor;
  metricLabel?: string;
  valueFormat?: (value: number) => string;
}): JSX.Element {
  const weeks = buildCalendarWeeks(days, start, end);
  if (weeks.length === 0) {
    return <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">No days to show.</p>;
  }
  const palette = PALETTES[color];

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
                {week.cells.map((cell) => (
                  <div
                    key={cell.key}
                    title={`${cell.key}: ${valueFormat(cell.value)}`}
                    aria-label={`${cell.key}: ${valueFormat(cell.value)}`}
                    className={cn(
                      "h-[11px] w-[11px] rounded-[2px]",
                      cell.inRange ? palette[cell.level] : "bg-transparent",
                    )}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
        <span className="mr-1">{metricLabel}</span>
        <span>Less</span>
        {palette.map((className, index) => (
          <span key={`legend-${index}`} className={cn("h-[11px] w-[11px] rounded-[2px]", className)} />
        ))}
        <span>More</span>
      </div>
    </div>
  );
}
