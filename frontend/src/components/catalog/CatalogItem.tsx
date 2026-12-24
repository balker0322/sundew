import type { ReactNode } from "react";
import type { CatalogItem as CatalogItemMeta } from "@/lib/widgetCatalog";

/**
 * Uniform frame for a catalog entry: a code/slug badge, the human name, a short
 * description and a slot for the live widget. The `<section id>` makes every
 * widget deep-linkable (`/catalog#chart-cashflow`).
 */
export function CatalogItem({
  item,
  children,
}: {
  item: CatalogItemMeta;
  children: ReactNode;
}): JSX.Element {
  return (
    <section id={item.id} className="scroll-mt-24 space-y-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="rounded-full bg-brand-soft px-2.5 py-0.5 font-mono text-[11px] font-semibold text-brand">
          {item.code}
        </span>
        <code className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
          {item.id}
        </code>
        <h3 className="font-display text-xl font-semibold text-ink">{item.name}</h3>
      </div>
      <p className="max-w-2xl text-xs leading-relaxed text-ink-muted">{item.description}</p>
      <div>{children}</div>
    </section>
  );
}
