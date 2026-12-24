import type { ReactNode } from "react";
import { Card } from "@/components/ui/field";
import { cn } from "@/lib/utils";

export function ChartCard({
  title,
  subtitle,
  action,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <Card className={cn("flex flex-col", className)}>
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-[1.15rem] font-semibold leading-tight text-ink">{title}</h3>
          {subtitle ? <p className="mt-1 text-xs text-ink-muted">{subtitle}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </Card>
  );
}

export function ChartEmpty({ label = "No activity in this period." }: { label?: string }): JSX.Element {
  return (
    <div className="flex h-full items-center justify-center py-16">
      <p className="text-sm text-ink-muted">{label}</p>
    </div>
  );
}
