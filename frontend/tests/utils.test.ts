import { describe, expect, it } from "vitest";
import {
  cleanName,
  cn,
  formatDate,
  formatMoney,
  formatMoneyCompact,
  formatMonthLabel,
  formatPercent,
  formatSignedMoney,
  setActiveCurrency,
} from "@/lib/utils";

describe("formatMoney", () => {
  it("formats as USD with two decimals", () => {
    expect(formatMoney("1234.5")).toBe("1,234.50 USD");
    expect(formatMoney(0)).toBe("0.00 USD");
    expect(formatMoney("650.00")).toBe("650.00 USD");
  });

  it("handles negatives and bad input gracefully", () => {
    expect(formatMoney("-12.5")).toBe("-12.50 USD");
    expect(formatMoney("not-a-number")).toBe("0.00 USD");
  });

  it("uses the active base commodity code", () => {
    setActiveCurrency("PHP");
    try {
      expect(formatMoney("1234.5")).toBe("1,234.50 PHP");
      expect(formatMoneyCompact(1500)).toBe("1.5K PHP");
      expect(formatSignedMoney(-10)).toBe("-10.00 PHP");
    } finally {
      setActiveCurrency("USD");
    }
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

describe("formatMoneyCompact", () => {
  it("abbreviates large amounts for chart axes", () => {
    expect(formatMoneyCompact(0)).toBe("0 USD");
    expect(formatMoneyCompact(1500)).toBe("1.5K USD");
    expect(formatMoneyCompact(-2000)).toBe("-2K USD");
  });
});

describe("formatSignedMoney", () => {
  it("prefixes the sign explicitly", () => {
    expect(formatSignedMoney("1234.56")).toBe("+1,234.56 USD");
    expect(formatSignedMoney(-10)).toBe("-10.00 USD");
    expect(formatSignedMoney(0)).toBe("0.00 USD");
    expect(formatSignedMoney("not-a-number")).toBe("0.00 USD");
  });
});

describe("formatPercent", () => {
  it("renders a percentage with the requested precision", () => {
    expect(formatPercent(42.5)).toBe("42.5%");
    expect(formatPercent(42.567)).toBe("42.6%");
    expect(formatPercent("bad")).toBe("0.0%");
  });
});

describe("formatMonthLabel", () => {
  it("turns a period key into a readable month", () => {
    expect(formatMonthLabel("2026-09")).toBe("Sep 2026");
    expect(formatMonthLabel("2026-01")).toBe("Jan 2026");
  });

  it("returns unparseable input unchanged", () => {
    expect(formatMonthLabel("garbage")).toBe("garbage");
  });
});

describe("cn", () => {
  it("joins truthy classes and drops falsy ones", () => {
    expect(cn("a", "", null, undefined, false, "b")).toBe("a b");
  });
});

describe("cleanName", () => {
  it("keeps valid names unchanged", () => {
    expect(cleanName("BPI Credit Card")).toBe("BPI Credit Card");
    expect(cleanName("Weekly Budget")).toBe("Weekly Budget");
  });

  it("trims edges and collapses whitespace", () => {
    expect(cleanName("  Gcash  ")).toBe("Gcash");
    expect(cleanName("Wigo   Recurring  Budget")).toBe("Wigo Recurring Budget");
  });

  it("removes non-alphanumeric characters", () => {
    expect(cleanName("Splitwise!!")).toBe("Splitwise");
    expect(cleanName("BPI - Credit / Card")).toBe("BPI Credit Card");
    expect(cleanName("café")).toBe("caf");
  });

  it("yields an empty string when nothing valid remains", () => {
    expect(cleanName("   ")).toBe("");
    expect(cleanName("!!!")).toBe("");
  });
});
