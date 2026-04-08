import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        mono: [
          "JetBrains Mono",
          "Fira Code",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "monospace",
        ],
      },
      colors: {
        // Libertarian palette: pure black + Gadsden yellow.
        // The "terminal-" prefix is kept so we don't have to rename
        // every Tailwind class in the codebase.
        terminal: {
          bg: "#000000", // pure black — matches the logo's background seamlessly
          panel: "#141207", // very dark warm panel
          border: "#3a3000", // dark mustard border
          dim: "#7a6a1a", // muted yellow for secondary text
          fg: "#f4e3a1", // cream foreground (pleasant on black)
          accent: "#ffd60a", // libertarian / Gadsden yellow
          warn: "#ff8c00", // orange (distinct from accent)
          err: "#ff3b30", // red
        },
      },
    },
  },
  plugins: [],
} satisfies Config;
