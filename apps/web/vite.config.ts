import { tanstackRouter } from "@tanstack/router-plugin/vite";

import { mainInitialChunks } from "./scripts/main-initial-chunks.ts";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  const isE2e = mode === "e2e";
  const env: { SUBSTRATE_WEB_URL?: string; SUBSTRATE_API_URL?: string } = loadEnv(
    mode,
    "../..",
    "",
  );
  const webURL = new URL(
    process.env.SUBSTRATE_WEB_URL ?? env.SUBSTRATE_WEB_URL ?? "http://localhost:3000",
  );
  const port = Number(webURL.port || (webURL.protocol === "https:" ? 443 : 80));
  const apiURL = process.env.SUBSTRATE_API_URL ?? env.SUBSTRATE_API_URL ?? "http://localhost:3001";
  const mainEntry = fileURLToPath(new URL("./index.html", import.meta.url));
  const previewEntry = fileURLToPath(new URL("./interface-preview.html", import.meta.url));
  const overlayEntry = fileURLToPath(new URL("./overlay.html", import.meta.url));
  const initialChunks = mainInitialChunks(mainEntry, [overlayEntry, previewEntry]);
  return {
    define: { __SUBSTRATE_BUILD__: JSON.stringify(isE2e ? "e2e" : randomUUID()) },
    cacheDir: process.env.VITE_CACHE_DIR,
    server: {
      port,
      strictPort: true,
      proxy: {
        "/desktop": { target: apiURL },
        "/api": { target: apiURL, ws: true },
      },
    },
    envDir: "../..",
    build: {
      manifest: isE2e,
      rolldownOptions: isE2e
        ? {
            input: [mainEntry, previewEntry],
            // Stable chunk filenames prevent an edit to one lazy route from cascading a new
            // filename hash into the root entry's dynamic-import map and invalidating all specs.
            output: {
              entryFileNames: "assets/[name].js",
              chunkFileNames: "assets/chunk-[name].js",
              assetFileNames: "assets/[name][extname]",
            },
          }
        : {
            input: { main: mainEntry, overlay: overlayEntry, preview: previewEntry },
            output: {
              codeSplitting: {
                groups: [
                  {
                    debugName: "main-initial",
                    name: initialChunks.name,
                    // Keep lazy modules lazy and leave preview/overlay dependency chunks untouched.
                    includeDependenciesRecursively: false,
                  },
                ],
              },
            },
          },
    },
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    plugins: [
      {
        name: "main-initial-modules",
        apply: "build",
        buildStart: initialChunks.buildStart,
      },
      tailwindcss(),
      tanstackRouter({ target: "react", autoCodeSplitting: true }),
      react({ compiler: true }),
      // Playwright blocks service workers, so E2E skips the secondary Workbox bundle.
      ...(isE2e
        ? []
        : [
            VitePWA({
              strategies: "injectManifest",
              srcDir: "src/service-worker",
              filename: "sw.ts",
              // The app registers the worker itself, and only outside the desktop app.
              injectRegister: false,
              registerType: "prompt",
              injectManifest: {
                globPatterns: ["**/*.{js,css,html,png,svg,woff2}"],
                // PlantUML is large and optional. Fetch it on first use, not on every PWA install.
                globIgnores: ["interface-preview.html", "overlay.html", "**/render-plantuml-*.js"],
              },
              manifest: {
                // Keep the identity previously inferred from start_url, even if the launch page changes.
                id: "/messages",
                name: "Substrate",
                short_name: "Substrate",
                description: "Messages, tasks, agents and contacts in one workspace.",
                start_url: "/messages",
                scope: "/",
                related_applications: [{ platform: "webapp", url: "/manifest.webmanifest" }],
                share_target: {
                  action: "/share/receive",
                  method: "POST",
                  enctype: "multipart/form-data",
                  params: {
                    title: "title",
                    text: "text",
                    url: "url",
                    files: [
                      {
                        name: "files",
                        accept: [
                          "image/*",
                          "video/*",
                          "audio/*",
                          "text/*",
                          "application/pdf",
                          "application/zip",
                          "application/octet-stream",
                        ],
                      },
                    ],
                  },
                },
                display: "standalone",
                shortcuts: [
                  {
                    name: "Review agent requests",
                    short_name: "Needs you",
                    url: "/agents?section=needs-you",
                  },
                  { name: "Inbox", url: "/notifications" },
                  { name: "Tasks", url: "/tasks" },
                  { name: "Agents", url: "/agents" },
                ],
                // Match the dark --rail: some Android WebAPKs keep this navigation-bar color
                // after page theme changes. This also makes the launch splash dark in both themes.
                theme_color: "#0b0c0e",
                background_color: "#0b0c0e",
                icons: [
                  { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" },
                  { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png" },
                  {
                    src: "/pwa-maskable-512x512.png",
                    sizes: "512x512",
                    type: "image/png",
                    purpose: "maskable",
                  },
                ],
              },
            }),
          ]),
    ],
  };
});
