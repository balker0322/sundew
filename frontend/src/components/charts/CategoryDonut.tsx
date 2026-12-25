"use client";

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { ChartEmpty } from "./ChartCard";
import { ChartTooltip } from "./ChartTooltip";
import { CATEGORY_COLORS } from "./palette";
import type { BudgetTotal } from "@/lib/types";
import { formatMoney, formatPercent } from "@/lib/utils";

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
    <div className="flex flex-col items-stretch gap-5">
      <div className="mx-auto h-48 w-48 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              isAnimationActive={false}
              data={series}
              dataKey="value"
              nameKey="name"
              innerRadius={50}
              outerRadius={78}
              paddingAngle={2}
              stroke="none"
            >
              {series.map((entry, index) => (
                <Cell key={entry.id} fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]} />
              ))}
            </Pie>
            <Tooltip content={<ChartTooltip />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="w-full flex-1 space-y-2.5">
        {series.map((entry, index) => (
          <li key={entry.id} className="flex items-center gap-2 text-sm">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: CATEGORY_COLORS[index % CATEGORY_COLORS.length] }}
            />
            <span className="truncate text-ink-soft">{entry.name}</span>
            <span className="ml-auto shrink-0 tabular-nums font-medium text-ink">
              {formatMoney(entry.value)}
            </span>
            <span className="w-12 shrink-0 text-right text-xs tabular-nums text-ink-muted">
              {formatPercent(total > 0 ? (entry.value / total) * 100 : 0)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
