"use client";

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartEmpty } from "./ChartCard";
import { ChartTooltip } from "./ChartTooltip";
import type { NetWorthPoint } from "@/lib/types";
import { formatMoneyCompact, formatMonthLabel } from "@/lib/utils";

const NET_WORTH_COLOR = "#6366f1";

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
              <stop offset="0%" stopColor={NET_WORTH_COLOR} stopOpacity={0.35} />
              <stop offset="100%" stopColor={NET_WORTH_COLOR} stopOpacity={0} />
            </linearGradient>
          </defs>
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
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: "#94a3b8", strokeOpacity: 0.3 }} />
          <Area
            dataKey="net_worth"
            name="Net worth"
            type="monotone"
            stroke={NET_WORTH_COLOR}
            strokeWidth={2}
            fill="url(#net-worth-fill)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
