import { describe, expect, it } from "vitest";
import { cn, formatDate, formatMoney } from "@/lib/utils";

describe("formatMoney", () => {
  it("formats as USD with two decimals", () => {
    expect(formatMoney("1234.5")).toBe("$1,234.50");
    expect(formatMoney(0)).toBe("$0.00");
    expect(formatMoney("650.00")).toBe("$650.00");
  });

  it("handles negatives and bad input gracefully", () => {
    expect(formatMoney("-12.5")).toBe("-$12.50");
    expect(formatMoney("not-a-number")).toBe("$0.00");
  });
});

describe("formatDate", () => {
  it("renders a readable date", () => {
    const output = formatDate("2026-09-01T09:00:00.000Z");
    expect(output).toMatch(/Sep 1, 2026/);
  });

  it("returns the input when it cannot be parsed", () => {
    expect(formatDate("garbage")).toBe("garbage");
  });
});

describe("cn", () => {
  it("joins truthy classes and drops falsy ones", () => {
    expect(cn("a", "", null, undefined, false, "b")).toBe("a b");
  });
});
