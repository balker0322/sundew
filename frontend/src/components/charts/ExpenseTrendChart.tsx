"use client";

import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartEmpty } from "./ChartCard";
import { ChartTooltip } from "./ChartTooltip";
import { CHART } from "./palette";
import type { CashFlowBucket } from "@/lib/types";
import { formatMoneyCompact, formatMonthLabel } from "@/lib/utils";

export function ExpenseTrendChart({ buckets }: { buckets: CashFlowBucket[] }): JSX.Element {
  if (buckets.length === 0) return <ChartEmpty />;

  const data = buckets.map((bucket) => ({
    label: formatMonthLabel(bucket.period),
    expense: Number(bucket.expense) || 0,
  }));
  const average = data.reduce((total, point) => total + point.expense, 0) / data.length;

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={CHART.grid} strokeOpacity={0.16} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: CHART.muted }}
            tickLine={false}
            axisLine={false}
            minTickGap={16}
          />
          <YAxis
            tickFormatter={(value: number) => formatMoneyCompact(value)}
            tick={{ fontSize: 11, fill: CHART.muted }}
            tickLine={false}
            axisLine={false}
            width={64}
          />
          <Tooltip content={<ChartTooltip />} cursor={{ fill: CHART.grid, fillOpacity: 0.07 }} />
          <ReferenceLine y={average} stroke={CHART.dew} strokeDasharray="4 4" />
          <Bar isAnimationActive={false} dataKey="expense" name="Expenses" fill={CHART.expense} radius={[4, 4, 0, 0]} maxBarSize={24} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
