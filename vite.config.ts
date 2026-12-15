import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { viteSingleFile } from "vite-plugin-singlefile";
import path from "node:path";

const baseUrl = process.env.VITE_BASE_URL || "./";
const singleFile = process.env.VITE_SINGLE_FILE === "1";

export default defineConfig({
  base: baseUrl,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      ...(singleFile
        ? {
            "virtual:pwa-register": path.resolve(
              __dirname,
              "./src/pwa-register.stub.ts",
            ),
          }
        : {}),
    },
  },
  plugins: [
    react(),
    ...(singleFile
      ? [viteSingleFile()]
      : [
          VitePWA({
            registerType: "autoUpdate",
            includeAssets: [
              "favicon.svg",
              "snake.svg",
              "icon-192.png",
              "icon-512.png",
            ],
            manifest: {
              name: "Quantum Chat",
              short_name: "Quantum",
              description: "P2P encrypted paper-key chat",
              theme_color: "#ffd60a",
              background_color: "#000000",
              display: "standalone",
              start_url: baseUrl,
              scope: baseUrl,
              icons: [
                {
                  src: "icon-192.png",
                  sizes: "192x192",
                  type: "image/png",
                },
                {
                  src: "icon-512.png",
                  sizes: "512x512",
                  type: "image/png",
                },
                {
                  src: "icon-512.png",
                  sizes: "512x512",
                  type: "image/png",
                  purpose: "any maskable",
                },
              ],
            },
            workbox: {
              globPatterns: ["**/*.{js,css,html,png,svg,webmanifest,ico}"],
              navigateFallback: "index.html",
              // Pliki do pobrania (np. /pobierz/quantum-chat.html na hostingu) nie mogą
              // dostać powłoki aplikacji z service workera zamiast samego pliku.
              navigateFallbackDenylist: [/\/pobierz(\/|$)/],
            },
          }),
        ]),
  ],
  test: {
    environment: "jsdom",
    globals: true,
  },
});
