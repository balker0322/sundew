import type { HTMLAttributes, InputHTMLAttributes, LabelHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string | null;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? (
        <p className="text-xs font-medium text-down">{error}</p>
      ) : hint ? (
        <p className="text-xs leading-relaxed text-ink-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>): JSX.Element {
  return (
    <label
      className={cn("block text-[13px] font-medium text-ink-soft", className)}
      {...props}
    />
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>): JSX.Element {
  return (
    <input
      className={cn(
        "block w-full rounded-xl border-0 bg-surface px-3.5 py-2.5 text-sm text-ink shadow-[inset_0_1px_2px_rgb(11_21_18/0.04)] ring-1 ring-inset ring-line-strong",
        "transition placeholder:text-ink-muted/70 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-brand",
        "disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-muted",
        "dark:shadow-none",
        className,
      )}
      {...props}
    />
  );
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>): JSX.Element {
  return (
    <select
      className={cn(
        "block w-full rounded-xl border-0 bg-surface px-3.5 py-2.5 pr-9 text-sm text-ink shadow-[inset_0_1px_2px_rgb(11_21_18/0.04)] ring-1 ring-inset ring-line-strong",
        "transition focus:outline-none focus:ring-2 focus:ring-inset focus:ring-brand",
        "disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-muted",
        "dark:shadow-none",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function Checkbox({ className, ...props }: InputHTMLAttributes<HTMLInputElement>): JSX.Element {
  return (
    <input
      type="checkbox"
      className={cn(
        "h-4 w-4 rounded border-line-strong bg-surface accent-[rgb(var(--brand))] focus:ring-2 focus:ring-dew focus:ring-offset-2 focus:ring-offset-surface",
        className,
      )}
      {...props}
    />
  );
}

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return (
    <div
      className={cn(
        "rounded-2xl border border-line/80 bg-surface p-5 shadow-bog sm:p-6",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  action,
}: {
  title: string;
  action?: ReactNode;
}): JSX.Element {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h3 className="font-display text-lg font-semibold text-ink">{title}</h3>
      {action}
    </div>
  );
}

export function ErrorBanner({ message }: { message: string | null }): JSX.Element | null {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-xl bg-down-soft px-3.5 py-2.5 text-sm text-down ring-1 ring-inset ring-down/20"
    >
      {message}
    </div>
  );
}

export function SuccessBanner({ message }: { message: string | null }): JSX.Element | null {
  if (!message) return null;
  return (
    <div
      role="status"
      className="rounded-xl bg-up-soft px-3.5 py-2.5 text-sm text-up ring-1 ring-inset ring-up/20"
    >
      {message}
    </div>
  );
}
