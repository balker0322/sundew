import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ContributionCalendar } from "@/components/charts/ContributionCalendar";

const RANGE = { start: "2026-01-01", end: "2026-01-10" };

describe("ContributionCalendar interaction", () => {
  it("makes each in-range day a selectable button", () => {
    const onSelectDay = vi.fn();
    render(
      <ContributionCalendar
        days={[{ date: "2026-01-05", value: 3 }]}
        start={RANGE.start}
        end={RANGE.end}
        onSelectDay={onSelectDay}
      />,
    );

    // Jan 1..10 are in range; the padded days of the surrounding weeks are not.
    expect(screen.getAllByRole("button")).toHaveLength(10);

    fireEvent.click(screen.getByRole("button", { name: /2026-01-05/ }));
    expect(onSelectDay).toHaveBeenCalledWith("2026-01-05");
  });

  it("marks the selected day as pressed", () => {
    render(
      <ContributionCalendar
        days={[]}
        start={RANGE.start}
        end={RANGE.end}
        selectedDate="2026-01-05"
        onSelectDay={() => {}}
      />,
    );

    expect(screen.getByRole("button", { name: /2026-01-05/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /2026-01-06/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("renders static cells when no day handler is given", () => {
    render(<ContributionCalendar days={[]} start={RANGE.start} end={RANGE.end} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
