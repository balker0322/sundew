"use client";

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartEmpty } from "./ChartCard";
import { ChartTooltip } from "./ChartTooltip";
import { CHART } from "./palette";
import type { NetWorthPoint } from "@/lib/types";
import { formatMoneyCompact, formatMonthLabel } from "@/lib/utils";

export function NetWorthChart({ points }: { points: NetWorthPoint[] }): JSX.Element {
  if (points.length === 0) return <ChartEmpty />;

  const data = points.map((point) => ({
    label: formatMonthLabel(point.period),
    net_worth: Number(point.net_worth) || 0,
  }));

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="net-worth-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CHART.brand} stopOpacity={0.3} />
              <stop offset="100%" stopColor={CHART.brand} stopOpacity={0} />
            </linearGradient>
          </defs>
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
          <Area
            isAnimationActive={false}
            dataKey="net_worth"
            name="Net worth"
            type="monotone"
            stroke={CHART.brand}
            strokeWidth={2.4}
            fill="url(#net-worth-fill)"
            activeDot={{ r: 4, strokeWidth: 0 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
