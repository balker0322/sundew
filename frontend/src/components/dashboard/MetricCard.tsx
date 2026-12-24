import { Card } from "@/components/ui/field";
import { cn } from "@/lib/utils";

export type MetricTone = "default" | "positive" | "negative";
export type DeltaTone = "positive" | "negative" | "neutral";

const valueToneClass: Record<MetricTone, string> = {
  default: "text-ink",
  positive: "text-up",
  negative: "text-down",
};

const deltaToneClass: Record<DeltaTone, string> = {
  positive: "bg-up-soft text-up",
  negative: "bg-down-soft text-down",
  neutral: "bg-surface-2 text-ink-muted",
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
    <Card className="relative overflow-hidden p-4 sm:p-5">
      <p className="text-[13px] font-medium text-ink-muted">{label}</p>
      <p
        className={cn(
          "mt-1.5 font-display text-[1.65rem] font-semibold leading-tight tracking-[-0.025em] tabular-nums",
          valueToneClass[tone],
        )}
      >
        {value}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {delta ? (
          <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 font-medium", deltaToneClass[deltaTone])}>
            {delta}
          </span>
        ) : null}
        {hint ? <span className="text-ink-muted">{hint}</span> : null}
      </div>
    </Card>
  );
}
