import type { Config } from "tailwindcss";

/** Convert a CSS custom property holding an RGB triplet into a Tailwind color. */
const token = (name: string): string => `rgb(var(${name}) / <alpha-value>)`;

const scale = (prefix: string, steps: number[]): Record<string, string> =>
  Object.fromEntries(steps.map((step) => [String(step), token(`--c-${prefix}-${step}`)]));

const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        canvas: token("--canvas"),
        surface: {
          DEFAULT: token("--surface"),
          2: token("--surface-2"),
        },
        ink: {
          DEFAULT: token("--ink"),
          soft: token("--ink-soft"),
          muted: token("--ink-muted"),
        },
        line: {
          DEFAULT: token("--line"),
          strong: token("--line-strong"),
        },
        brand: {
          DEFAULT: token("--brand"),
          hover: token("--brand-hover"),
          soft: token("--brand-soft"),
        },
        dew: {
          DEFAULT: token("--dew"),
          deep: token("--dew-deep"),
          soft: token("--dew-soft"),
        },
        up: {
          DEFAULT: token("--up"),
          soft: token("--up-soft"),
        },
        down: {
          DEFAULT: token("--down"),
          soft: token("--down-soft"),
        },
        side: {
          DEFAULT: token("--side"),
          2: token("--side-2"),
          line: token("--side-line"),
          ink: token("--side-ink"),
          soft: token("--side-soft"),
          faint: token("--side-faint"),
        },
        "chart-1": token("--chart-1"),
        "chart-2": token("--chart-2"),
        "chart-3": token("--chart-3"),
        "chart-4": token("--chart-4"),

        // The legacy utility scales are re-pointed at the bog palette so that
        // every existing surface/ink/accent utility shares one coherent theme.
        slate: scale("slate", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        indigo: scale("indigo", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        emerald: scale("emerald", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        rose: scale("rose", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        amber: scale("amber", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        red: scale("red", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
      },
      fontFamily: {
        sans: ["var(--font-spline)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-fraunces)", "Iowan Old Style", "Georgia", "serif"],
      },
      boxShadow: {
        bog: "0 1px 2px rgb(11 21 18 / 0.04), 0 12px 32px -20px rgb(11 21 18 / 0.28)",
        "bog-lift": "0 2px 4px rgb(11 21 18 / 0.05), 0 22px 48px -24px rgb(11 21 18 / 0.35)",
        pool: "inset 0 1px 0 rgb(255 255 255 / 0.07), 0 30px 60px -30px rgb(6 14 11 / 0.75)",
      },
      backgroundImage: {
        "dew-glow":
          "radial-gradient(120% 90% at 88% 0%, rgb(var(--dew) / 0.26) 0%, transparent 55%), radial-gradient(90% 80% at 12% 100%, rgb(var(--brand) / 0.28) 0%, transparent 58%)",
      },
    },
  },
  plugins: [],
};

export default config;
