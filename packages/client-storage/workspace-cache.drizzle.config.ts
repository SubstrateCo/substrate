import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/schema/workspace-cache.ts",
  out: "./workspace-cache-migrations",
});
