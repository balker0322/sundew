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
import type { NetWorthPoint } from "@/lib/types";
import { formatMoneyCompact, formatMonthLabel } from "@/lib/utils";

const ASSETS_COLOR = "#10b981";
const LIABILITIES_COLOR = "#f43f5e";
const NET_WORTH_COLOR = "#6366f1";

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
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Line dataKey="assets" name="Assets" type="monotone" stroke={ASSETS_COLOR} strokeWidth={2} dot={false} />
          <Line
            dataKey="liabilities"
            name="Liabilities"
            type="monotone"
            stroke={LIABILITIES_COLOR}
            strokeWidth={2}
            dot={false}
          />
          <Line
            dataKey="net_worth"
            name="Net worth"
            type="monotone"
            stroke={NET_WORTH_COLOR}
            strokeWidth={2.5}
            dot={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
