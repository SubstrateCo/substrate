import {
  bucket,
  defineRailway,
  fn,
  github,
  postgres,
  preserve,
  project,
  redis,
  service,
} from "railway/iac";

const repository = "SubstrateCo/substrate";
const region = "us-east4-eqdc4a";
const port = "8080";
const apiURL = "https://api.substrateco.xyz";
const webURL = "https://app.substrateco.xyz";
const adminHost = "admin.substrateco.xyz";

export default defineRailway(() => {
  const db = postgres("postgres", { region });
  const cache = redis("valkey", { region });
  const storage = bucket("storage", { region: "iad" });

  const api = service("api", {
    source: github(repository),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "deploy/api/Dockerfile",
      watchPatterns: [
        "apps/server/**",
        "packages/**",
        "package.json",
        "tsconfig.json",
        "turbo.json",
        "bun.lock",
        "deploy/api/**",
      ],
    },
    preDeploy: "bun packages/database/src/migrate.ts",
    healthcheck: "/health",
    healthcheckTimeout: 120,
    replicas: { [region]: 1 },
    domains: [{ domain: "api.substrateco.xyz", port: Number(port) }],
    env: {
      NODE_ENV: "production",
      // Secrets are set with `railway variables --set` and never written here.
      BETTER_AUTH_SECRET: preserve(),
      AI_GATEWAY_API_KEY: preserve(),
      AGENT_DECISION_MODEL: "typesafe-ai/jev-1.14.0",
      POSTHOG_API_KEY: preserve(),
      PORT: port,
      SERVER_PORT: port,
      SUBSTRATE_API_URL: apiURL,
      SUBSTRATE_WEB_URL: webURL,
      FRONTEND_ORIGINS: `https://${adminHost}`,
      DATABASE_URL: db.env.DATABASE_URL,
      VALKEY_URL: cache.env.REDIS_URL,
      SUBSTRATE_CLIENT_IP_SOURCE: "railway",
      S3_ENDPOINT: "${{storage.ENDPOINT}}",
      S3_REGION: "${{storage.REGION}}",
      S3_BUCKET: "${{storage.BUCKET}}",
      S3_ACCESS_KEY_ID: "${{storage.ACCESS_KEY_ID}}",
      S3_SECRET_ACCESS_KEY: "${{storage.SECRET_ACCESS_KEY}}",
      // Resend SMTP. Outbound SMTP needs the Railway Pro plan.
      SMTP_HOST: "smtp.resend.com",
      SMTP_PORT: "465",
      SMTP_SECURE: "true",
      SMTP_USER: "resend",
      SMTP_PASSWORD: preserve(),
      EMAIL_FROM: "Substrate <noreply@substrateco.xyz>",
      // "Substrate Web Production" OAuth client in GCP project substrate-515521.
      GOOGLE_CLIENT_ID: "101818974635-3dgl6172j9499tn9v967m5sq78pimtem.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: preserve(),
      // Web Push. The keys are one pair; replacing them ends every browser's subscription.
      VAPID_PUBLIC_KEY: preserve(),
      VAPID_PRIVATE_KEY: preserve(),
      VAPID_SUBJECT: "https://substrateco.xyz",
      // Stripe billing: the live secret key, the signing secret of the endpoint
      // https://api.substrateco.xyz/api/webhooks/stripe, and the seat price (USD 8 per member).
      STRIPE_SECRET_KEY: preserve(),
      STRIPE_WEBHOOK_SECRET: preserve(),
      STRIPE_SEAT_PRICE_ID: preserve(),
      STRIPE_PORTAL_CONFIGURATION_ID: preserve(),
      CLOUDFLARE_SFU_APP_ID: preserve(),
      CLOUDFLARE_SFU_APP_SECRET: preserve(),
      CLOUDFLARE_TURN_KEY_ID: preserve(),
      CLOUDFLARE_TURN_KEY_API_TOKEN: preserve(),
      SUBSTRATE_WINDOWS_DOWNLOAD_URL:
        "https://github.com/SubstrateCo/substrate/releases/latest/download/Substrate-Setup.exe",
      SUBSTRATE_MAC_DOWNLOAD_URL:
        "https://github.com/SubstrateCo/substrate/releases/latest/download/Substrate-mac-arm64.dmg",
      // Enable after the first production x64 release, not while only test artifacts exist:
      // https://github.com/SubstrateCo/substrate/releases/latest/download/Substrate-mac-x64.dmg
      SUBSTRATE_MAC_X64_DOWNLOAD_URL: preserve(),
    },
  });

  const web = service("web", {
    source: github(repository),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "deploy/web/Dockerfile",
      watchPatterns: [
        "apps/web/**",
        "apps/admin/**",
        "packages/contracts/**",
        "package.json",
        "tsconfig.json",
        "turbo.json",
        "bun.lock",
        "deploy/web/**",
      ],
    },
    healthcheck: "/",
    replicas: { [region]: 1 },
    domains: [
      { domain: "app.substrateco.xyz", port: Number(port) },
      { domain: adminHost, port: Number(port) },
    ],
    env: {
      PORT: port,
      API_UPSTREAM: `http://\${{api.RAILWAY_PRIVATE_DOMAIN}}:${port}`,
      ADMIN_HOST: adminHost,
    },
  });

  const redirect = service("redirect", {
    source: github(repository),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "deploy/redirect/Dockerfile",
      watchPatterns: ["deploy/redirect/**"],
    },
    healthcheck: "/",
    replicas: { [region]: 1 },
    domains: [
      { domain: "substrateco.xyz", port: Number(port) },
      { domain: "www.substrateco.xyz", port: Number(port) },
    ],
    env: {
      PORT: port,
    },
  });

  const meetingAnalytics = fn("meeting-analytics", {
    codeFile: new URL("./functions/meeting-usage.ts", import.meta.url),
    replicas: { [region]: 1 },
    deploy: {
      cronSchedule: "0 2 * * *",
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 3,
    },
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      // The function needs Account Analytics read permission, not SFU or TURN secrets.
      CLOUDFLARE_ACCOUNT_ID: preserve(),
      CLOUDFLARE_ANALYTICS_API_TOKEN: preserve(),
      CLOUDFLARE_SFU_APP_ID: api.env.CLOUDFLARE_SFU_APP_ID,
      CLOUDFLARE_TURN_KEY_ID: api.env.CLOUDFLARE_TURN_KEY_ID,
      POSTHOG_API_KEY: api.env.POSTHOG_API_KEY,
    },
  });

  return project("substrate", {
    resources: [db, cache, storage, api, web, redirect, meetingAnalytics],
  });
});
