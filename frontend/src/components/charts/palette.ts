/** Theme-aware chart colors. The tokens are RGB triplets defined in globals.css. */
export const CHART = {
  income: "rgb(var(--up))",
  expense: "rgb(var(--down))",
  net: "rgb(var(--chart-1))",
  brand: "rgb(var(--brand))",
  dew: "rgb(var(--dew))",
  muted: "rgb(var(--ink-muted))",
  grid: "rgb(var(--ink-muted))",
} as const;

/** Botanical bog palette for categorical series (violet, teal, clay, moss, dew, crimson). */
export const CATEGORY_COLORS = [
  "rgb(var(--chart-1))",
  "rgb(var(--chart-2))",
  "rgb(var(--chart-3))",
  "rgb(var(--chart-4))",
  "rgb(var(--dew))",
  "rgb(var(--brand))",
  "rgb(var(--ink-muted))",
] as const;
