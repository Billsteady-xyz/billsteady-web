/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

/** The CSP in vercel.json would silently block an RPC host it doesn't list,
 * and with it every payment. Fail the build instead. */
function assertRpcAllowedByCsp() {
  const rpcUrl = process.env.VITE_STELLAR_MAINNET_RPC_URL;
  if (!rpcUrl) return;
  const { hostname, origin } = new URL(rpcUrl);
  const allowed = hostname.endsWith(".stellar.org") || readFileSync("vercel.json", "utf8").includes(origin);
  if (!allowed) throw new Error(`Add ${origin} to connect-src in vercel.json: the CSP blocks it.`);
}
assertRpcAllowedByCsp();

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      workbox: {
        // Only what the first screen needs. The Stellar SDK and wallet code
        // are about 1MB, too much to download in the background on mobile
        // data before someone has decided to connect. They are cached the
        // first time they are used instead.
        globPatterns: ["index.html", "assets/app-*.js", "assets/*.{css,woff2}"],
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith("/assets/"),
            handler: "CacheFirst",
            options: { cacheName: "assets", expiration: { maxEntries: 60 } },
          },
        ],
      },
      manifest: {
        name: "BillSteady",
        short_name: "BillSteady",
        description: "Pay Nigerian bills with XLM or USDC, straight from your own wallet.",
        theme_color: "#0f766e",
        background_color: "#fffbf2",
        display: "standalone",
        icons: [
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          {
            src: "maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
    }),
  ],
  build: {
    target: "es2020",
    rollupOptions: { output: { entryFileNames: "assets/app-[hash].js" } },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    // e2e/ holds Playwright specs (run via `pnpm test:e2e`), not Vitest ones.
    exclude: ["**/node_modules/**", "e2e/**"],
  },
});
