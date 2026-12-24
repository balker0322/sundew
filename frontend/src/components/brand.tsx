import { cn } from "@/lib/utils";

/**
 * Sundew's mark: a rosette of glandular leaf-tentacles catching dew.
 * Drawn in currentColor so it can sit on peat or lichen surfaces, with a
 * little gold dew that stays recognisable at any size.
 */
export function SundewMark({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={cn("h-8 w-8 shrink-0", className)}
    >
      <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 34V20" opacity="0.85" />
        <path
          d="M20 28c-5.6-.8-9.6-4.9-10.6-10.4 4.8.3 8.4 2.8 10.6 7"
          fill="currentColor"
          fillOpacity="0.22"
        />
        <path
          d="M20 28c5.6-.8 9.6-4.9 10.6-10.4-4.8.3-8.4 2.8-10.6 7"
          fill="currentColor"
          fillOpacity="0.14"
        />
        <path
          d="M20 21.5c-3.1-2.8-4.7-6.5-4.3-10.8 3.3 2 5.3 5 5.8 8.9"
          fill="currentColor"
          fillOpacity="0.18"
        />
        <path
          d="M20 21.5c3.1-2.8 4.7-6.5 4.3-10.8-3.3 2-5.3 5-5.8 8.9"
          fill="currentColor"
          fillOpacity="0.1"
        />
        <path d="M20 20.5c-1.7-3.5-1.8-7.1-.2-10.9 1.8 3.5 2 7.1.2 10.9" />
      </g>
      <circle cx="9.6" cy="17.8" r="1.5" fill="rgb(var(--dew))" />
      <circle cx="30.4" cy="17.8" r="1.5" fill="rgb(var(--dew))" />
      <circle cx="15.2" cy="11" r="1.3" fill="rgb(var(--dew))" />
      <circle cx="24.8" cy="11" r="1.3" fill="rgb(var(--dew))" />
      <circle cx="20" cy="6.6" r="1.7" fill="rgb(var(--dew))" />
    </svg>
  );
}

export function SundewWordmark({ className }: { className?: string }): JSX.Element {
  return (
    <span
      className={cn(
        "font-display text-[1.55rem] font-semibold leading-none tracking-[-0.035em]",
        className,
      )}
    >
      sundew
    </span>
  );
}

export function BrandLockup({
  className,
  markClassName,
  wordmarkClassName,
  tagline,
}: {
  className?: string;
  markClassName?: string;
  wordmarkClassName?: string;
  tagline?: string;
}): JSX.Element {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <SundewMark className={markClassName} />
      <span className="flex flex-col leading-none">
        <SundewWordmark className={wordmarkClassName} />
        {tagline ? (
          <span className="mt-1 text-[10px] font-medium tracking-wide opacity-65">{tagline}</span>
        ) : null}
      </span>
    </span>
  );
}
