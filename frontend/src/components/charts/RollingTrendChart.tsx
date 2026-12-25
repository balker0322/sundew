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
import { formatMoneyCompact } from "@/lib/utils";

export interface RollingTrendSeriesPoint {
  label: string;
  value: number;
  average: number;
}

/**
 * A monthly series (bars or a line) with a trailing rolling-average overlay.
 * Pass `percent` for rate series such as the savings rate.
 */
export function RollingTrendChart({
  points,
  color,
  valueName,
  averageName,
  as = "bar",
  percent = false,
}: {
  points: RollingTrendSeriesPoint[];
  color: string;
  valueName: string;
  averageName: string;
  as?: "bar" | "line";
  percent?: boolean;
}): JSX.Element {
  if (points.length === 0) return <ChartEmpty />;

  const format = percent ? (value: number | string) => `${(Number(value) || 0).toFixed(1)}%` : undefined;

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={CHART.grid} strokeOpacity={0.16} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: CHART.muted }}
            tickLine={false}
            axisLine={false}
            minTickGap={16}
          />
          <YAxis
            tickFormatter={
              percent
                ? (value: number) => `${value.toFixed(0)}%`
                : (value: number) => formatMoneyCompact(value)
            }
            tick={{ fontSize: 11, fill: CHART.muted }}
            tickLine={false}
            axisLine={false}
            width={64}
          />
          <Tooltip
            content={<ChartTooltip formatter={format} />}
            cursor={
              as === "bar"
                ? { fill: CHART.grid, fillOpacity: 0.07 }
                : { stroke: CHART.grid, strokeOpacity: 0.3 }
            }
          />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          {as === "bar" ? (
            <Bar isAnimationActive={false} dataKey="value" name={valueName} fill={color} radius={[4, 4, 0, 0]} maxBarSize={24} />
          ) : (
            <Line
              isAnimationActive={false}
              dataKey="value"
              name={valueName}
              type="monotone"
              stroke={color}
              strokeWidth={2.2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 0 }}
            />
          )}
          <Line
            isAnimationActive={false}
            dataKey="average"
            name={averageName}
            type="monotone"
            stroke={CHART.muted}
            strokeWidth={1.8}
            strokeDasharray="4 4"
            dot={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
