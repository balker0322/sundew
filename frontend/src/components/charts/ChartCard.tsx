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
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          {subtitle ? <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p> : null}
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
      <p className="text-sm text-slate-400 dark:text-slate-500">{label}</p>
    </div>
  );
}
