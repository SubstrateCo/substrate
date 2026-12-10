import { tanstackRouter } from "@tanstack/router-plugin/vite";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env: { SUBSTRATE_API_URL?: string } = loadEnv(mode, "../..", "");
  const apiURL = process.env.SUBSTRATE_API_URL ?? env.SUBSTRATE_API_URL ?? "http://localhost:3001";
  return {
    envDir: "../..",
    server: {
      port: 3002,
      strictPort: true,
      proxy: { "/api": { target: apiURL } },
    },
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    plugins: [
      tailwindcss(),
      tanstackRouter({ target: "react", autoCodeSplitting: true }),
      react({ compiler: true }),
    ],
  };
});
