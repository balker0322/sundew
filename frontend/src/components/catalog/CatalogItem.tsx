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
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300">
          {item.code}
        </span>
        <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {item.id}
        </code>
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{item.name}</h3>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">{item.description}</p>
      <div>{children}</div>
    </section>
  );
}
