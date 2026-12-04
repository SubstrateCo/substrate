import { expectTimeout } from "./e2e/test-support/timeouts";
import { defineConfig } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100";
const apiURL = process.env.PLAYWRIGHT_API_URL ?? "http://localhost:3101";
process.env.PLAYWRIGHT_BASE_URL = baseURL;
process.env.PLAYWRIGHT_API_URL = apiURL;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS ?? (process.env.CI ? 4 : 6)),
  timeout: 15_000,
  expect: { timeout: expectTimeout },
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [
    ["list"],
    ["./e2e/test-support/measurement/timing-reporter.ts"],
    ["html", { open: "never" }],
  ],
  use: {
    baseURL,
    browserName: "chromium",
    headless: true,
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
    actionTimeout: 5_000,
    navigationTimeout: 10_000,
    // Auth cookies and signed URLs can appear in traces. Do not collect them by default.
    trace: "off",
    video: process.env.E2E_RECORD_VIDEO ? "on" : "off",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "bun scripts/start-e2e.ts",
      cwd: "../server",
      url: `${apiURL}/api/auth/ok`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        NODE_ENV: "test",
        SUBSTRATE_MEASURE_WORK: "1",
        // A second stack on other ports gets its own channel, so parallel runs do not cross-talk.
        REALTIME_CHANNEL:
          apiURL === "http://localhost:3101"
            ? "substrate:realtime:e2e"
            : `substrate:realtime:e2e:${new URL(apiURL).port}`,
        DATABASE_URL:
          process.env.E2E_DATABASE_URL ??
          "postgres://substrate_e2e:substrate_e2e@localhost:5434/substrate_e2e_test",
        SUBSTRATE_API_URL: apiURL,
        SUBSTRATE_WEB_URL: baseURL,
        SUBSTRATE_WINDOWS_DOWNLOAD_URL: "https://downloads.example.test/Substrate.exe",
        SUBSTRATE_MAC_DOWNLOAD_URL: "https://downloads.example.test/Substrate-mac-arm64.dmg",
        BETTER_AUTH_SECRET: "substrate-e2e-only-secret-not-for-production",
        GOOGLE_CLIENT_ID: "substrate-e2e-google-client",
        GOOGLE_CLIENT_SECRET: "substrate-e2e-google-secret",
        SMTP_HOST: "localhost",
        SMTP_PORT: process.env.SMTP_PORT ?? "1025",
        SMTP_SECURE: "false",
        SMTP_USER: "",
        SMTP_PASSWORD: "",
        EMAIL_FROM: "Substrate E2E <e2e@example.test>",
      },
    },
    {
      command: "bun scripts/start-e2e.ts",
      url: baseURL,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        SUBSTRATE_WEB_URL: baseURL,
        SUBSTRATE_API_URL: apiURL,
      },
    },
  ],
});
