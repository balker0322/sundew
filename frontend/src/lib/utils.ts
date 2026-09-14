export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

/**
 * Mirror of the backend's name cleaner: collapse whitespace, drop any
 * character outside A-Z a-z 0-9, then collapse leftover gaps and trim.
 */
export function cleanName(value: string): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed
    .replace(/[^A-Za-z0-9 ]/g, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

let activeCurrency = "USD";

/**
 * Set the commodity code appended to every formatted amount (e.g. ``USD``,
 * ``PHP``). The auth provider keeps this in sync with the user's base currency;
 * amounts are shown as ``1,234.56 USD`` rather than a hard-coded currency mark.
 */
export function setActiveCurrency(code: string | null | undefined): void {
  activeCurrency = (code ?? "").trim() || "USD";
}

export function getActiveCurrency(): string {
  return activeCurrency;
}

function formatDecimal(value: string | number, options: Intl.NumberFormatOptions): string {
  const numeric = typeof value === "string" ? Number.parseFloat(value) : value;
  const safe = Number.isNaN(numeric) ? 0 : numeric;
  return new Intl.NumberFormat("en-US", options).format(safe);
}

export function formatMoney(value: string | number): string {
  const amount = formatDecimal(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${amount} ${activeCurrency}`;
}

export function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

/** Compact currency for chart axes, e.g. `$1.2k`, `$3.4M`, `-$1.2k`. */
export function formatMoneyCompact(value: string | number): string {
  const amount = formatDecimal(value, {
    notation: "compact",
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });
  return `${amount} ${activeCurrency}`;
}

/** Currency with an explicit leading sign, e.g. `+1,234.56 USD` / `-10.00 USD`. */
export function formatSignedMoney(value: string | number): string {
  const numeric = typeof value === "string" ? Number.parseFloat(value) : value;
  const safe = Number.isNaN(numeric) ? 0 : numeric;
  if (safe > 0) return `+${formatMoney(safe)}`;
  if (safe < 0) return `-${formatMoney(Math.abs(safe))}`;
  return formatMoney(0);
}

/** A percentage value (already multiplied by 100), e.g. `42.5%`. */
export function formatPercent(value: string | number, digits = 1): string {
  const numeric = typeof value === "string" ? Number.parseFloat(value) : value;
  const safe = Number.isNaN(numeric) ? 0 : numeric;
  return `${safe.toFixed(digits)}%`;
}

const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** Render a `YYYY-MM` period key as `Sep 2026`. Unparseable input is returned as-is. */
export function formatMonthLabel(period: string): string {
  const [year, month] = period.split("-");
  const index = Number.parseInt(month ?? "", 10) - 1;
  if (!year || Number.isNaN(index) || index < 0 || index > 11) return period;
  return `${MONTH_LABELS[index]} ${year}`;
}
