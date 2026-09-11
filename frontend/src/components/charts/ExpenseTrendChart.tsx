"use client";

import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartEmpty } from "./ChartCard";
import { ChartTooltip } from "./ChartTooltip";
import type { CashFlowBucket } from "@/lib/types";
import { formatMoneyCompact, formatMonthLabel } from "@/lib/utils";

const EXPENSE_COLOR = "#f43f5e";
const AVERAGE_COLOR = "#6366f1";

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
          <CartesianGrid stroke="#94a3b8" strokeOpacity={0.2} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "#94a3b8" }}
            tickLine={false}
            axisLine={false}
            minTickGap={16}
          />
          <YAxis
            tickFormatter={(value: number) => formatMoneyCompact(value)}
            tick={{ fontSize: 11, fill: "#94a3b8" }}
            tickLine={false}
            axisLine={false}
            width={64}
          />
          <Tooltip content={<ChartTooltip />} cursor={{ fill: "#94a3b8", fillOpacity: 0.08 }} />
          <ReferenceLine y={average} stroke={AVERAGE_COLOR} strokeDasharray="4 4" />
          <Bar dataKey="expense" name="Expenses" fill={EXPENSE_COLOR} radius={[3, 3, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
