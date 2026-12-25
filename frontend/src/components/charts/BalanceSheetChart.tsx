"use client";

import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartEmpty } from "./ChartCard";
import { ChartTooltip } from "./ChartTooltip";
import { CHART } from "./palette";
import type { NetWorthPoint } from "@/lib/types";
import { formatMoneyCompact, formatMonthLabel } from "@/lib/utils";

/** Assets, liabilities and net worth over time (positive/negative internal balances). */
export function BalanceSheetChart({ points }: { points: NetWorthPoint[] }): JSX.Element {
  if (points.length === 0) return <ChartEmpty />;

  const data = points.map((point) => ({
    label: formatMonthLabel(point.period),
    assets: Number(point.assets) || 0,
    liabilities: Number(point.liabilities) || 0,
    net_worth: Number(point.net_worth) || 0,
  }));

  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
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
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: CHART.grid, strokeOpacity: 0.3 }} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Line
            isAnimationActive={false}
            dataKey="assets"
            name="Assets"
            type="monotone"
            stroke={CHART.income}
            strokeWidth={2.2}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 0 }}
          />
          <Line
            isAnimationActive={false}
            dataKey="liabilities"
            name="Liabilities"
            type="monotone"
            stroke={CHART.expense}
            strokeWidth={2.2}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 0 }}
          />
          <Line
            isAnimationActive={false}
            dataKey="net_worth"
            name="Net worth"
            type="monotone"
            stroke={CHART.brand}
            strokeWidth={2.6}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 0 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
