import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./tooling/agent-evals/src/experiments/schema/index.ts",
  out: "./tooling/agent-evals/migrations",
});
