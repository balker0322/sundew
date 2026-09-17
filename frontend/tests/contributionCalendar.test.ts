import { describe, expect, it } from "vitest";
import { buildCalendarWeeks, toDateKey } from "@/components/charts/ContributionCalendar";

describe("buildCalendarWeeks", () => {
  it("lays out Sunday-first weeks and pads days outside the range", () => {
    const weeks = buildCalendarWeeks([], "2026-01-01", "2026-01-14");

    expect(weeks).toHaveLength(3);
    expect(weeks[0].cells[0]).toMatchObject({ key: "2025-12-28", inRange: false });
    expect(weeks[0].cells[4]).toMatchObject({ key: "2026-01-01", inRange: true });
    expect(weeks[2].cells[4]).toMatchObject({ key: "2026-01-15", inRange: false });
    expect(weeks.every((week) => week.cells)).toBeTruthy();
  });

  it("labels the month that starts inside a week", () => {
    const weeks = buildCalendarWeeks([], "2026-01-01", "2026-02-10");

    expect(weeks[0].monthLabel).toBe("Jan");
    expect(weeks.some((week) => week.monthLabel === "Feb")).toBe(true);
  });

  it("scales levels from the non-zero values and keeps zeros empty", () => {
    const weeks = buildCalendarWeeks(
      [
        { date: "2026-01-02", value: 1 },
        { date: "2026-01-03", value: 2 },
        { date: "2026-01-04", value: 3 },
        { date: "2026-01-05", value: 4 },
      ],
      "2026-01-01",
      "2026-01-10",
    );
    const level = (key: string): number => {
      const cell = weeks.flatMap((week) => week.cells).find((candidate) => candidate.key === key);
      return cell?.level ?? -1;
    };

    expect(level("2026-01-02")).toBe(1);
    expect(level("2026-01-03")).toBe(2);
    expect(level("2026-01-04")).toBe(3);
    expect(level("2026-01-05")).toBe(4);
    expect(level("2026-01-06")).toBe(0);
  });

  it("gives equal non-zero values a single low level", () => {
    const weeks = buildCalendarWeeks(
      [
        { date: "2026-01-02", value: 5 },
        { date: "2026-01-03", value: 5 },
      ],
      "2026-01-01",
      "2026-01-10",
    );
    const levels = weeks.flatMap((week) => week.cells).filter((cell) => cell.value > 0).map((cell) => cell.level);
    expect(levels).toEqual([1, 1]);
  });

  it("formats local date keys without timezone drift", () => {
    expect(toDateKey(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("shades signed values on a symmetric diverging scale", () => {
    const weeks = buildCalendarWeeks(
      [
        { date: "2026-01-02", value: 10 },
        { date: "2026-01-03", value: -10 },
        { date: "2026-01-04", value: 5 },
        { date: "2026-01-05", value: -2 },
        { date: "2026-01-06", value: 0 },
      ],
      "2026-01-01",
      "2026-01-10",
      { signed: true },
    );
    const level = (key: string): number | undefined =>
      weeks.flatMap((week) => week.cells).find((cell) => cell.key === key)?.level;

    // Equal magnitudes shade equally dark, on opposite sides of zero.
    expect(level("2026-01-02")).toBe(4);
    expect(level("2026-01-03")).toBe(-4);
    expect(level("2026-01-04")).toBe(2);
    expect(level("2026-01-05")).toBe(-1);
    expect(level("2026-01-06")).toBe(0);
  });

  it("carries per-day metadata through to cells", () => {
    const weeks = buildCalendarWeeks(
      [{ date: "2026-01-02", value: -7, meta: "in 0.00 USD / out 7.00 USD" }],
      "2026-01-01",
      "2026-01-10",
    );
    const cell = weeks.flatMap((week) => week.cells).find((candidate) => candidate.key === "2026-01-02");
    expect(cell?.meta).toBe("in 0.00 USD / out 7.00 USD");
  });
});
