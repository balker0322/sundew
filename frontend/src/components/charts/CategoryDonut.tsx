"use client";

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { ChartEmpty } from "./ChartCard";
import { ChartTooltip } from "./ChartTooltip";
import type { BudgetTotal } from "@/lib/types";
import { formatMoney, formatPercent } from "@/lib/utils";

const COLORS = ["#6366f1", "#10b981", "#f43f5e", "#f59e0b", "#0ea5e9", "#a855f7", "#64748b"];
const MAX_SLICES = 6;

export function CategoryDonut({
  data,
  emptyLabel = "No categories yet.",
}: {
  data: BudgetTotal[];
  emptyLabel?: string;
}): JSX.Element {
  const entries = data
    .map((entry) => ({ id: entry.id, name: entry.name, value: Math.abs(Number(entry.total) || 0) }))
    .filter((entry) => entry.value > 0)
    .sort((a, b) => b.value - a.value);

  if (entries.length === 0) return <ChartEmpty label={emptyLabel} />;

  const head = entries.slice(0, MAX_SLICES);
  const tailTotal = entries.slice(MAX_SLICES).reduce((sum, entry) => sum + entry.value, 0);
  const series = tailTotal > 0 ? [...head, { id: "__other__", name: "Other", value: tailTotal }] : head;
  const total = series.reduce((sum, entry) => sum + entry.value, 0);

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="h-52 w-52 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={series}
              dataKey="value"
              nameKey="name"
              innerRadius={54}
              outerRadius={82}
              paddingAngle={2}
              stroke="none"
            >
              {series.map((entry, index) => (
                <Cell key={entry.id} fill={COLORS[index % COLORS.length]} />
              ))}
            </Pie>
            <Tooltip content={<ChartTooltip />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="w-full flex-1 space-y-2">
        {series.map((entry, index) => (
          <li key={entry.id} className="flex items-center gap-2 text-sm">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: COLORS[index % COLORS.length] }}
            />
            <span className="truncate text-slate-600 dark:text-slate-300">{entry.name}</span>
            <span className="ml-auto shrink-0 tabular-nums font-medium text-slate-800 dark:text-slate-100">
              {formatMoney(entry.value)}
            </span>
            <span className="w-12 shrink-0 text-right text-xs tabular-nums text-slate-400 dark:text-slate-500">
              {formatPercent(total > 0 ? (entry.value / total) * 100 : 0)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
