import base from "./playwright.config";
import { defineConfig } from "@playwright/test";

// Set before Playwright loads the fixtures in its test workers.
const appOrigin = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3201").origin;
process.env.PLAYWRIGHT_BASE_URL = appOrigin;

// Spread, not defineConfig(base, …): that form appends this server to the base suite's servers.
export default defineConfig({
  ...base,
  testMatch: "**/*work-budget.spec.ts",
  testIgnore: [],
  use: { ...base.use, baseURL: appOrigin },
  webServer: {
    command: "bun scripts/start-e2e.ts",
    url: `${appOrigin}/api/auth/ok`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      NODE_ENV: "test",
      SUBSTRATE_MEASURE_WORK: "1",
      REALTIME_CHANNEL: "substrate:realtime:integration-work-budget",
      DATABASE_URL:
        process.env.E2E_DATABASE_URL ??
        "postgres://substrate_e2e:substrate_e2e@localhost:5434/substrate_e2e_test",
      SUBSTRATE_API_URL: appOrigin,
      SUBSTRATE_WEB_URL: appOrigin,
      BETTER_AUTH_SECRET: "substrate-integration-only-secret-not-for-production",
      SMTP_HOST: "localhost",
      SMTP_PORT: "1025",
      SMTP_SECURE: "false",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      EMAIL_FROM: "Substrate Integration <integration@example.test>",
    },
  },
});
