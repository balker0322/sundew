import { describe, expect, it } from "vitest";
import { WIDGET_RENDERERS } from "@/components/catalog/widgets";
import { CATALOG_GROUPS, CATALOG_ITEM_BY_ID, WIDGET_CATALOG } from "@/lib/widgetCatalog";

describe("widget catalog registry", () => {
  it("has unique ids and codes", () => {
    const ids = WIDGET_CATALOG.map((item) => item.id);
    const codes = WIDGET_CATALOG.map((item) => item.code);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(codes).size).toBe(codes.length);
    expect(ids.every((id) => id.length > 0)).toBe(true);
  });

  it("has a renderer for every item and no orphans", () => {
    const ids = new Set(WIDGET_CATALOG.map((item) => item.id));
    for (const id of ids) {
      expect(typeof WIDGET_RENDERERS[id], `missing renderer for ${id}`).toBe("function");
    }
    for (const id of Object.keys(WIDGET_RENDERERS)) {
      expect(ids.has(id), `orphan renderer ${id}`).toBe(true);
    }
  });

  it("covers every group with at least one item", () => {
    for (const group of CATALOG_GROUPS) {
      expect(WIDGET_CATALOG.some((item) => item.group === group.id), `empty group ${group.id}`).toBe(true);
    }
  });

  it("indexes items by id", () => {
    expect(CATALOG_ITEM_BY_ID["chart-cashflow"]?.code).toBe("C-01");
    expect(CATALOG_ITEM_BY_ID["control-buttons"]?.group).toBe("controls");
  });
});
