import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyThemeClass,
  getStoredTheme,
  isSystemDark,
  resolveDark,
  THEME_KEY,
  type ThemePreference,
} from "@/lib/theme";

function setSystemDark(matches: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
}

describe("theme helpers", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove("dark");
    setSystemDark(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stores and reads the preference", () => {
    expect(getStoredTheme()).toBe("system");
    localStorage.setItem(THEME_KEY, "dark");
    expect(getStoredTheme()).toBe("dark");
    localStorage.setItem(THEME_KEY, "something-else");
    expect(getStoredTheme()).toBe("system");
  });

  it("reports the system preference", () => {
    expect(isSystemDark()).toBe(false);
    setSystemDark(true);
    expect(isSystemDark()).toBe(true);
  });

  it("resolves explicit preferences regardless of the OS setting", () => {
    setSystemDark(true);
    expect(resolveDark("light")).toBe(false);
    expect(resolveDark("dark")).toBe(true);
    expect(resolveDark("system")).toBe(true);

    setSystemDark(false);
    expect(resolveDark("system")).toBe(false);
  });

  it("applies and removes the dark class on the document element", () => {
    applyThemeClass("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    applyThemeClass("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    applyThemeClass("system" as ThemePreference);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
