import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Primary brand — teal
        brand: {
          DEFAULT: "#0F766E",
          light:   "#14B8A6",
          dark:    "#0D5C56",
        },
        // Semantic surface tokens
        ink:    "#1A1A1A",   // primary text
        canvas: "#F7F8FA",  // page background
        border: "#E5E7EB",  // default border

        // Lead score tokens
        hot:   "#DC2626",  // red-600
        warm:  "#D97706",  // amber-600
        cold:  "#6B7280",  // gray-500
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        new:   "#2563EB" as any, // blue-600  (key is valid in object literals)

        // Reachability tokens
        valid:   "#16A34A",  // green-600
        suspect: "#D97706",  // amber-600 (same as warm)
      },

      fontFamily: {
        // CSS variable injected by next/font in root layout
        sans: ["var(--font-inter)", "ui-sans-serif", "system-ui", "-apple-system", "sans-serif"],
        mono: ["ui-monospace", "SF Mono", "Cascadia Code", "monospace"],
      },

      boxShadow: {
        // Gentle card shadow — no harsh drop shadows
        card: "0 1px 3px 0 rgb(0 0 0 / 0.06), 0 1px 2px -1px rgb(0 0 0 / 0.04)",
      },

      borderRadius: {
        // Extra-soft corners to complement generous whitespace
        "2xl": "1rem",
        "3xl": "1.25rem",
      },

      spacing: {
        // Mobile-first tap targets (WCAG 2.5.5 — 44px minimum)
        "tap": "2.75rem",   // 44px
        "tap-lg": "3.25rem", // 52px
      },
    },
  },
  plugins: [],
};

export default config;
