import { defineConfig } from "@playwright/test";

// PLAYWRIGHT_BASE_URL targets an already running stack. Without it, the suite starts its own API
// servers; request-only tests need no web bundle, so the first API origin is the trusted origin.
const target = process.env.PLAYWRIGHT_BASE_URL;
const appOrigin = new URL(target ?? "http://localhost:3201").origin;
// Set before Playwright loads the fixtures in its test workers.
process.env.PLAYWRIGHT_BASE_URL = appOrigin;
const instances = Number(process.env.INTEGRATION_INSTANCES ?? 3);

export default defineConfig({
  testDir: "./integration",
  testIgnore: "**/*work-budget.spec.ts",
  fullyParallel: true,
  workers: Number(process.env.INTEGRATION_WORKERS ?? 6),
  timeout: 20_000,
  expect: { timeout: 15_000 },
  reporter: "./scripts/errors-reporter.ts",
  use: {
    baseURL: appOrigin,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: target
    ? undefined
    : {
        command: "bun scripts/start-integration.ts",
        // Sets INTEGRATION_API_URLS; the fixtures give each worker one of these servers.
        wait: { stdout: /Integration API ready on (?<integration_api_urls>\S+)/ },
        timeout: 120_000,
        reuseExistingServer: false,
        env: {
          NODE_ENV: "test",
          INTEGRATION_INSTANCES: String(instances),
          DATABASE_POOL_SIZE: "8",
          REALTIME_CHANNEL: "substrate:realtime:integration",
          DATABASE_URL:
            process.env.INTEGRATION_DATABASE_URL ??
            "postgres://substrate_e2e:substrate_e2e@localhost:5434/substrate_int_e2e_test",
          SUBSTRATE_WEB_URL: appOrigin,
          BETTER_AUTH_SECRET: "substrate-integration-only-secret-not-for-production",
          GOOGLE_CLIENT_ID: "substrate-integration-google-client",
          GOOGLE_CLIENT_SECRET: "substrate-integration-google-secret",
          SMTP_HOST: "localhost",
          SMTP_PORT: "1025",
          SMTP_SECURE: "false",
          SMTP_USER: "",
          SMTP_PASSWORD: "",
          EMAIL_FROM: "Substrate Integration <integration@example.test>",
          // The native push spec serves a fake Expo Push Service here.
          EXPO_PUSH_API_URL: "http://localhost:3290/push",
        },
      },
});
