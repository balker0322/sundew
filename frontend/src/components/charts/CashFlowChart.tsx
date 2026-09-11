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
import type { CashFlowBucket } from "@/lib/types";
import { formatMoneyCompact, formatMonthLabel } from "@/lib/utils";

const INCOME_COLOR = "#10b981";
const EXPENSE_COLOR = "#f43f5e";
const NET_COLOR = "#6366f1";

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
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="income" name="Income" fill={INCOME_COLOR} radius={[3, 3, 0, 0]} maxBarSize={28} />
          <Bar dataKey="expense" name="Expenses" fill={EXPENSE_COLOR} radius={[3, 3, 0, 0]} maxBarSize={28} />
          <Line dataKey="net" name="Net" type="monotone" stroke={NET_COLOR} strokeWidth={2} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
