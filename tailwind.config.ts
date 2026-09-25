import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Primary brand — violet.
        //
        // This token is used BOTH as text on white (the wordmark, every inline
        // link) and as a background carrying white text (every primary button),
        // so it has to clear AA in both directions. violet-700 measures about
        // 7:1 against white either way; violet-600 would have left button
        // labels at roughly 4.6:1, which is borderline at the 14px the buttons
        // actually use.
        brand: {
          DEFAULT: "#6D28D9",
          light:   "#8B5CF6",
          dark:    "#5B21B6",
          // For tinted surfaces that must stay readable under dark text.
          wash:    "#F5F3FF",
        },
        // Semantic surface tokens
        ink:    "#18161F",   // primary text — a violet-leaning near-black
        muted:  "#6B6478",   // secondary text, warm grey rather than blue grey
        canvas: "#F6F5FA",  // page background — faintly violet so white cards read as raised
        border: "#E7E4F0",  // default border, tinted to match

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
        // Gentle card shadow — no harsh drop shadows. Tinted with the brand hue
        // rather than neutral black, which is what stops a page of white cards
        // on a white background from looking flat.
        card: "0 1px 2px 0 rgb(24 22 31 / 0.04), 0 1px 3px 0 rgb(109 40 217 / 0.05)",
        "card-hover": "0 2px 4px -1px rgb(24 22 31 / 0.06), 0 4px 12px -2px rgb(109 40 217 / 0.10)",
        nav: "0 1px 0 0 rgb(231 228 240 / 1), 0 4px 16px -8px rgb(109 40 217 / 0.15)",
      },

      borderRadius: {
        // Extra-soft corners to complement generous whitespace
        "2xl": "1rem",
        "3xl": "1.25rem",
      },

      // Headings set tighter than body text; the default tracking made every
      // card title read a size larger than it is.
      letterSpacing: {
        tightest: "-0.03em",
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
