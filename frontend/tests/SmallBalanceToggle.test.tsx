import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SmallBalanceToggle } from "@/components/dashboard/SmallBalanceToggle";

describe("SmallBalanceToggle", () => {
  it("labels the hidden state and reports toggles", () => {
    const onToggle = vi.fn();
    render(<SmallBalanceToggle shown={false} onToggle={onToggle} />);

    const button = screen.getByRole("button", { name: /show small balances/i });
    expect(button).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("labels the shown state", () => {
    render(<SmallBalanceToggle shown onToggle={vi.fn()} />);
    expect(screen.getByRole("button", { name: /hide small balances/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});
