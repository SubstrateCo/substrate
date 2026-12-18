import { expectTimeout } from "./e2e/test-support/timeouts";
import { defineConfig, type ReporterDescription } from "@playwright/test";
import { availableParallelism } from "node:os";

// Chromium flags for specs sending real media through the local SFU on loopback.
const realMediaBrowserArgs = [
  "--use-fake-device-for-media-stream",
  "--autoplay-policy=no-user-gesture-required",
  "--allow-loopback-in-peer-connection",
];

// Scale workers and stacks with available CPU cores so local runs saturate multi-core machines
// without exceeding PostgreSQL's connection limit. Each stack runs an API server and web proxy
// on ports + 10 * i.
const cpus = availableParallelism();
const workers = Number(
  process.env.E2E_WORKERS ?? (process.env.CI ? 4 : Math.min(8, Math.max(6, Math.floor(cpus / 2)))),
);
const instances = Number(
  process.env.E2E_INSTANCES ??
    (process.env.CI ? 3 : Math.min(4, Math.max(3, Math.ceil(workers / 2)))),
);
// Real-media WebRTC encoding is CPU-intensive; keeping meetings at 2 workers prevents software
// video encoders from starving concurrent workflow workers into 15 s timeouts.
const meetingWorkers = Number(process.env.E2E_MEETING_WORKERS ?? 2);
if (!Number.isInteger(instances) || instances < 1 || instances > 9)
  throw new Error("E2E_INSTANCES must be a whole number from 1 to 9.");
// Workers inherit these from the main process, which keeps the first stack's origins.
const firstWeb = new URL(
  (process.env.E2E_FIRST_WEB_URL ??= process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100"),
);
const firstApi = new URL(
  (process.env.E2E_FIRST_API_URL ??= process.env.PLAYWRIGHT_API_URL ?? "http://localhost:3101"),
);
const stack = (url: URL, index: number) =>
  `${url.protocol}//${url.hostname}:${Number(url.port) + 10 * index}`;
const webURLs = Array.from({ length: instances }, (_, index) => stack(firstWeb, index));
const apiURLs = Array.from({ length: instances }, (_, index) => stack(firstApi, index));
// Each worker uses one stack for its browser pages and API requests. Playwright sets the parallel
// index in a worker before it loads this file there; the main process uses the first stack.
const index = Number(process.env.TEST_PARALLEL_INDEX ?? 0) % instances;
const baseURL = webURLs[index]!;
const apiURL = apiURLs[index]!;
// Set before Playwright loads the fixtures in its test workers.
process.env.PLAYWRIGHT_BASE_URL = baseURL;
process.env.PLAYWRIGHT_API_URL = apiURL;
// Meetings use the local SFU from compose.yaml (`bun run services:test`). The server and the
// fault-injection specs both read these values.
process.env.CLOUDFLARE_SFU_APP_ID ??= "local-meetings";
process.env.CLOUDFLARE_SFU_APP_SECRET ??= "local-development-only";
process.env.CLOUDFLARE_SFU_API_URL ??= "http://localhost:8788/v1";

const reporters: ReporterDescription[] = [
  ["list"],
  ["./e2e/test-support/measurement/timing-reporter.ts"],
];
if (process.env.CI || process.env.E2E_HTML_REPORT === "1") {
  reporters.push(["html", { open: "never" }]);
}

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  workers,
  timeout: 15_000,
  expect: { timeout: expectTimeout },
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: reporters,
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
  // Playwright queues projects in this order. Meetings hold the longest tests, so they start
  // first instead of running alone at the end. Sharing the Chromium launch config at project
  // scope avoids respawning a fresh browser per spec file.
  projects: [
    {
      name: "meetings",
      testMatch: /[\\/]e2e[\\/]meetings[\\/].*\.spec\.ts$/,
      workers: meetingWorkers,
      use: {
        channel: "chromium",
        launchOptions: { args: realMediaBrowserArgs },
      },
    },
    {
      name: "workflows",
      testIgnore: /[\\/]e2e[\\/]meetings[\\/]/,
      use: {
        launchOptions: {
          args: [
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-sync",
            "--no-first-run",
            "--mute-audio",
          ],
        },
      },
    },
  ],
  webServer: [
    {
      command: "bun scripts/start-e2e.ts",
      cwd: "../server",
      wait: { stdout: /E2E API ready/ },
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        NODE_ENV: "test",
        SUBSTRATE_MEASURE_WORK: "1",
        E2E_API_URLS: apiURLs.join(","),
        E2E_WEB_URLS: webURLs.join(","),
        // The servers share one database, so their pools together stay under its 100 connections.
        DATABASE_POOL_SIZE: String(Math.min(10, Math.floor(72 / instances))),
        // The stacks of one suite share a channel, as production instances do. A second suite on
        // other ports gets its own channel, so parallel runs do not cross-talk.
        REALTIME_CHANNEL:
          firstApi.origin === "http://localhost:3101"
            ? "substrate:realtime:e2e"
            : `substrate:realtime:e2e:${firstApi.port}`,
        DATABASE_URL:
          process.env.E2E_DATABASE_URL ??
          "postgres://substrate_e2e:substrate_e2e@localhost:5434/substrate_e2e_test",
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
      wait: { stdout: /E2E web ready/ },
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        E2E_WEB_URLS: webURLs.join(","),
        E2E_API_URLS: apiURLs.join(","),
      },
    },
  ],
});
