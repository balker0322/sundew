"use client";

import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartEmpty } from "./ChartCard";
import { ChartTooltip } from "./ChartTooltip";
import { CHART } from "./palette";
import type { CashFlowBucket } from "@/lib/types";
import { formatMoneyCompact, formatMonthLabel } from "@/lib/utils";

export function CashFlowChart({ buckets }: { buckets: CashFlowBucket[] }): JSX.Element {
  if (buckets.length === 0) return <ChartEmpty />;

  const data = buckets.map((bucket) => ({
    label: formatMonthLabel(bucket.period),
    income: Number(bucket.income) || 0,
    expense: Number(bucket.expense) || 0,
    net: Number(bucket.net) || 0,
  }));

  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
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
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Bar isAnimationActive={false} dataKey="income" name="Income" fill={CHART.income} radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Bar isAnimationActive={false} dataKey="expense" name="Expenses" fill={CHART.expense} radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Line
            isAnimationActive={false}
            dataKey="net"
            name="Net"
            type="monotone"
            stroke={CHART.net}
            strokeWidth={2.2}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 0 }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
