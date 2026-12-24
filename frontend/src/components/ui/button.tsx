import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
type ButtonSize = "sm" | "md";

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-brand text-white shadow-[0_8px_18px_-10px_rgb(var(--brand)/0.9)] hover:bg-brand-hover active:translate-y-px",
  secondary:
    "bg-surface text-ink-soft ring-1 ring-inset ring-line-strong hover:bg-surface-2 hover:text-ink",
  danger:
    "bg-down text-white hover:brightness-95 dark:text-[#2B1710] shadow-[0_8px_18px_-12px_rgb(var(--down)/0.8)]",
  ghost: "text-ink-soft hover:bg-surface-2 hover:text-ink",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "px-3 py-1.5 text-xs",
  md: "px-4 py-2 text-sm",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "primary", size = "md", loading, disabled, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-full font-medium transition",
        "disabled:cursor-not-allowed disabled:opacity-55 disabled:shadow-none",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dew focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
});

export function Spinner({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      className={cn("h-4 w-4 animate-spin", className)}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  );
}
