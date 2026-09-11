import { Card } from "@/components/ui/field";
import { cn } from "@/lib/utils";

export type MetricTone = "default" | "positive" | "negative";
export type DeltaTone = "positive" | "negative" | "neutral";

const valueToneClass: Record<MetricTone, string> = {
  default: "text-slate-900 dark:text-slate-100",
  positive: "text-emerald-600 dark:text-emerald-400",
  negative: "text-rose-600 dark:text-rose-400",
};

const deltaToneClass: Record<DeltaTone, string> = {
  positive: "text-emerald-600 dark:text-emerald-400",
  negative: "text-rose-600 dark:text-rose-400",
  neutral: "text-slate-500 dark:text-slate-400",
};

export function MetricCard({
  label,
  value,
  tone = "default",
  delta,
  deltaTone = "neutral",
  hint,
}: {
  label: string;
  value: string;
  tone?: MetricTone;
  delta?: string | null;
  deltaTone?: DeltaTone;
  hint?: string | null;
}): JSX.Element {
  return (
    <Card className="py-4">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {label}
      </p>
      <p className={cn("mt-2 text-2xl font-bold tabular-nums", valueToneClass[tone])}>{value}</p>
      <div className="mt-1 flex min-h-[16px] flex-wrap items-center gap-x-1.5 text-xs">
        {delta ? <span className={cn("font-medium tabular-nums", deltaToneClass[deltaTone])}>{delta}</span> : null}
        {hint ? <span className="text-slate-400 dark:text-slate-500">{hint}</span> : null}
      </div>
    </Card>
  );
}
