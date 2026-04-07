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
        terminal: {
          bg: "#0a0a0a",
          panel: "#111111",
          border: "#1f1f1f",
          dim: "#3a3a3a",
          fg: "#d4d4d4",
          accent: "#39ff14",
          warn: "#ffb000",
          err: "#ff3b30",
        },
      },
    },
  },
  plugins: [],
} satisfies Config;
