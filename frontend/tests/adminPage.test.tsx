import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminPage from "@/app/(dashboard)/admin/page";
import { api } from "@/lib/api";

const auth = vi.hoisted(() => ({
  user: { is_admin: false } as { is_admin: boolean },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: auth.user }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe("AdminPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    auth.user = { is_admin: false };
  });

  it("does not fetch or show configuration for a normal account", () => {
    const getConfig = vi.spyOn(api, "getAdminConfig");
    render(<AdminPage />);
    expect(screen.getByText("Admin access required")).toBeInTheDocument();
    expect(getConfig).not.toHaveBeenCalled();
  });

  it("loads and saves public URL and config variables for an admin", async () => {
    auth.user = { is_admin: true };
    const getConfig = vi.spyOn(api, "getAdminConfig").mockResolvedValue({
      public_url: "https://old.example.com",
      variables: { support_email: "old@example.com" },
    });
    const updateConfig = vi.spyOn(api, "updateAdminConfig").mockResolvedValue({
      public_url: "https://new.example.com",
      variables: { support_email: "new@example.com" },
    });

    render(<AdminPage />);

    const publicUrl = await screen.findByLabelText("Public URL");
    expect(getConfig).toHaveBeenCalled();
    expect(publicUrl).toHaveValue("https://old.example.com");

    fireEvent.change(publicUrl, { target: { value: "https://new.example.com" } });
    fireEvent.change(screen.getByLabelText("Variable 1 value"), {
      target: { value: "new@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save configuration/i }));

    await waitFor(() =>
      expect(updateConfig).toHaveBeenCalledWith({
        public_url: "https://new.example.com",
        variables: { support_email: "new@example.com" },
      }),
    );
    expect(await screen.findByText("Configuration saved.")).toBeInTheDocument();
  });
});
