import { offlineBillingEnvironment } from "../scripts/offline-billing";
import { testEnvironment } from "../scripts/test-environment";
import { parseServerEnvironment } from "./environment";
import { describe, expect, test } from "bun:test";

const base = {
  ...testEnvironment,
  BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters",
  DATABASE_URL: "postgres://localhost/test",
  SMTP_HOST: "localhost",
  EMAIL_FROM: "test@example.com",
};
const parse = (env: Record<string, string | undefined>) =>
  parseServerEnvironment({ ...base, ...env });

const production = {
  NODE_ENV: "production",
  DATABASE_URL: undefined,
  RUNTIME_DATABASE_URL: "postgres://runtime@private/database",
  CLOUDFLARE_SFU_API_URL: "https://rtc.live.cloudflare.com/v1",
  SUBSTRATE_API_URL: "https://api.example.com",
  SUBSTRATE_WEB_URL: "https://app.example.com",
  S3_ENDPOINT: "https://storage.example.com",
  S3_REGION: "us-east-1",
  S3_BUCKET: "private",
  S3_ACCESS_KEY_ID: "key",
  S3_SECRET_ACCESS_KEY: "secret",
  STRIPE_SECRET_KEY: "sk_live_example",
  STRIPE_WEBHOOK_SECRET: "whsec_example",
  STRIPE_SEAT_PRICE_ID: "price_example",
  STRIPE_PORTAL_CONFIGURATION_ID: "bpc_substrate",
  SERVER_PORT: "8080",
  VALKEY_URL: "redis://valkey.internal:6379",
  SMTP_USER: "user",
  SMTP_PASSWORD: "password",
  POSTHOG_API_KEY: "phc_test",
  SUBSTRATE_WINDOWS_DOWNLOAD_URL: "https://downloads.example.com/setup.exe",
  SUBSTRATE_MAC_DOWNLOAD_URL: "https://downloads.example.com/setup.dmg",
  GOOGLE_CLIENT_ID: "google-id",
  GOOGLE_CLIENT_SECRET: "google-secret",
  CLOUDFLARE_SFU_APP_ID: "app",
  CLOUDFLARE_SFU_APP_SECRET: "secret",
  CLOUDFLARE_TURN_KEY_ID: "key",
  CLOUDFLARE_TURN_KEY_API_TOKEN: "token",
  VAPID_PUBLIC_KEY: "public",
  VAPID_PRIVATE_KEY: "private",
  VAPID_SUBJECT: "mailto:ops@example.com",
};

describe("server environment", () => {
  test("production accepts only the API database credential", () => {
    expect(parse(production).databaseURL).toBe(production.RUNTIME_DATABASE_URL);
    for (const value of [undefined, " ", "postgres://private/db", "https://runtime@private/db"])
      expect(() => parse({ ...production, RUNTIME_DATABASE_URL: value })).toThrow(
        "RUNTIME_DATABASE_URL",
      );
    for (const key of [
      "DATABASE_URL",
      "MIGRATION_DATABASE_URL",
      "MEETING_ANALYTICS_DATABASE_URL",
    ]) {
      const mixed = { ...production, [key]: "postgres://other@private/database" };
      expect(() => parse(mixed)).toThrow(key);
      expect(() => parse({ ...mixed, RUNTIME_DATABASE_URL: undefined })).toThrow(key);
    }
  });

  test("analytics approval is optional and accepts only a role name", () => {
    expect(parse(production).meetingAnalyticsRole).toBeUndefined();
    const approved = { ...production, MEETING_ANALYTICS_ROLE: "meeting_analytics" };
    expect(parse(approved).meetingAnalyticsRole).toBe("meeting_analytics");
    expect(parse(approved).databaseURL).toBe(production.RUNTIME_DATABASE_URL);
    for (const value of [
      " ",
      "analytics:secret",
      "postgres://analytics:secret@db/app",
      "a".repeat(64),
    ]) {
      expect(() => parse({ ...production, MEETING_ANALYTICS_ROLE: value })).toThrow(
        "MEETING_ANALYTICS_ROLE",
      );
    }
  });

  test("only production requires the restricted workspace runtime role", () => {
    expect(parse(production).production).toBe(true);
    expect(parse({ NODE_ENV: "test" }).production).toBe(false);
    expect(parse({ NODE_ENV: "development" }).production).toBe(false);
  });

  test.each([
    "SERVER_PORT",
    "AI_GATEWAY_API_KEY",
    "AGENT_DECISION_MODEL",
    "VALKEY_URL",
    "SMTP_USER",
    "SMTP_PASSWORD",
    "POSTHOG_API_KEY",
    "SUBSTRATE_WINDOWS_DOWNLOAD_URL",
    "SUBSTRATE_MAC_DOWNLOAD_URL",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "CLOUDFLARE_SFU_APP_ID",
    "CLOUDFLARE_SFU_APP_SECRET",
    "CLOUDFLARE_TURN_KEY_ID",
    "CLOUDFLARE_TURN_KEY_API_TOKEN",
    "VAPID_PUBLIC_KEY",
    "VAPID_PRIVATE_KEY",
    "VAPID_SUBJECT",
    "S3_REGION",
    "S3_BUCKET",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "S3_ENDPOINT",
  ])("rejects missing or blank %s in every runtime", (key) => {
    for (const NODE_ENV of ["development", "test", "production"])
      for (const value of [undefined, "", "   "])
        expect(() =>
          parse({
            ...production,
            NODE_ENV,
            DATABASE_URL: NODE_ENV === "production" ? undefined : base.DATABASE_URL,
            [key]: value,
          }),
        ).toThrow(key);
  });
  test("production enables configured integrations without requiring Microsoft or extra origins", () => {
    const config = parse(production);
    expect(config.smtp.auth).toEqual({ user: "user", pass: "password" });
    expect(config.posthogApiKey).toBe("phc_test");
    expect(config.decisionGateway).toEqual({
      apiKey: testEnvironment.AI_GATEWAY_API_KEY,
      model: testEnvironment.AGENT_DECISION_MODEL,
    });
    expect(config.meetingSfu.appId).toBe("app");
    expect(config.meetingTurn.keyId).toBe("key");
    expect(config.push.publicKey).toBe("public");
    expect(config.calendarProviders.google.clientId).toBe("google-id");
    expect(config.calendarProviders.microsoft).toBeUndefined();
    expect(config.windowsDownloadURL).toBe(production.SUBSTRATE_WINDOWS_DOWNLOAD_URL);
    expect(config.macDownloadURL).toBe(production.SUBSTRATE_MAC_DOWNLOAD_URL);
    expect(config.macX64DownloadURL).toBeUndefined();
    expect(config.valkeyURL).toBe(production.VALKEY_URL);
    expect(config.port).toBe(8080);
  });
  test("production reports every missing integration even when whole credential groups are absent", () => {
    const keys = [
      "SMTP_USER",
      "SMTP_PASSWORD",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "CLOUDFLARE_SFU_APP_ID",
      "CLOUDFLARE_SFU_APP_SECRET",
      "CLOUDFLARE_TURN_KEY_ID",
      "CLOUDFLARE_TURN_KEY_API_TOKEN",
      "VAPID_PUBLIC_KEY",
      "VAPID_PRIVATE_KEY",
      "VAPID_SUBJECT",
    ];
    const missing = Object.fromEntries(keys.map((key) => [key, undefined]));
    let error = "";
    try {
      parse({ ...production, ...missing });
    } catch (caught) {
      error = String(caught);
    }
    for (const key of keys) expect(error).toContain(`${key}: Required.`);
  });
  test("PostHog trims its API key", () => {
    expect(parse(production).posthogApiKey).toBe("phc_test");
    expect(parse({ POSTHOG_API_KEY: " phc_test " }).posthogApiKey).toBe("phc_test");
    expect(() => parse({ POSTHOG_API_KEY: "   " })).toThrow("POSTHOG_API_KEY");
  });
  test("HTTP and e2e test servers cannot enable Stripe from inherited credentials", () => {
    const inherited = {
      NODE_ENV: "test",
      STRIPE_SECRET_KEY: "sk_test_inherited",
      STRIPE_WEBHOOK_SECRET: "whsec_inherited",
      STRIPE_SEAT_PRICE_ID: "price_inherited",
      STRIPE_SANDBOX_E2E: "1",
      SUBSTRATE_DELETE_LOCKED_ORGANIZATIONS: "1",
    };
    const env = { ...inherited, ...offlineBillingEnvironment };
    const config = parse(env);
    expect(config.stripe).toBeUndefined();
    expect(config.deleteLockedOrganizations).toBe(false);
    expect(env.STRIPE_SANDBOX_E2E).toBe("0");
  });
  test("production forbids an alternate SFU endpoint", () => {
    expect(
      parse({
        CLOUDFLARE_SFU_APP_ID: "local",
        CLOUDFLARE_SFU_APP_SECRET: "local",
        CLOUDFLARE_SFU_API_URL: "http://localhost:8788/v1",
      }).meetingSfu.apiURL,
    ).toBe("http://localhost:8788/v1");
    expect(() =>
      parse({ ...production, CLOUDFLARE_SFU_API_URL: "http://localhost:8788/v1" }),
    ).toThrow("SFU API overrides");
  });
  test("the skill catalog defaults to skills.sh and only development and tests may replace it", () => {
    expect(parse({}).skillCatalogURL).toBe("https://skills.sh");
    expect(parse(production).skillCatalogURL).toBe("https://skills.sh");
    expect(parse({ SKILLS_CATALOG_URL: "http://127.0.0.1:4000" }).skillCatalogURL).toBe(
      "http://127.0.0.1:4000",
    );
    expect(() => parse({ SKILLS_CATALOG_URL: "http://127.0.0.1:4000/api" })).toThrow(
      "SKILLS_CATALOG_URL",
    );
    expect(() =>
      parse({ ...production, SKILLS_CATALOG_URL: "https://catalog.example.com" }),
    ).toThrow("Skill catalog overrides");
  });
  test("link titles are fetched by default and only development and tests may turn them off", () => {
    expect(parse({}).fetchLinkTitles).toBe(true);
    expect(parse(production).fetchLinkTitles).toBe(true);
    expect(parse({ SUBSTRATE_FETCH_LINK_TITLES: "0" }).fetchLinkTitles).toBe(false);
    expect(() => parse({ SUBSTRATE_FETCH_LINK_TITLES: "false" })).toThrow(
      "SUBSTRATE_FETCH_LINK_TITLES",
    );
    expect(() => parse({ ...production, SUBSTRATE_FETCH_LINK_TITLES: "0" })).toThrow(
      "Link titles can only be turned off",
    );
  });
  test("work measurement is opt-in and rejects ambiguous flags", () => {
    expect(parse({}).measureWork).toBe(false);
    expect(parse({ SUBSTRATE_MEASURE_WORK: "0" }).measureWork).toBe(false);
    expect(parse({ SUBSTRATE_MEASURE_WORK: "1" }).measureWork).toBe(true);
    expect(() => parse({ SUBSTRATE_MEASURE_WORK: "true" })).toThrow("SUBSTRATE_MEASURE_WORK");
  });
  test("production requires explicit secure public origins", () => {
    expect(parse(production).apiURL).toBe(production.SUBSTRATE_API_URL);
    for (const key of ["SUBSTRATE_API_URL", "SUBSTRATE_WEB_URL"]) {
      for (const value of [
        undefined,
        "",
        "http://app.example.com",
        "https://localhost",
        "https://127.0.0.2",
        "https://[::1]",
        "https://[::ffff:127.0.0.1]",
        "https://[::ffff:7f00:1]",
        "https://app.localhost",
      ]) {
        expect(() => parse({ ...production, [key]: value })).toThrow(key);
      }
    }
  });

  test("production rejects insecure or loopback extra frontend origins", () => {
    for (const value of [
      "http://admin.example.com",
      "https://localhost:3000",
      "https://127.0.0.1",
      "https://[::1]",
      "https://[::ffff:127.0.0.1]",
      "https://[::ffff:7f00:1]",
    ]) {
      expect(() => parse({ ...production, FRONTEND_ORIGINS: value })).toThrow("FRONTEND_ORIGINS");
    }
    expect(
      parse({ ...production, FRONTEND_ORIGINS: "https://admin.example.com" }).trustedOrigins,
    ).toContain("https://admin.example.com");
  });

  test("pool size is a positive integer", () => {
    expect(parse({}).databasePoolSize).toBe(10);
    expect(parse({ DATABASE_POOL_SIZE: "24" }).databasePoolSize).toBe(24);
    for (const value of ["0", "-1", "1.5", "bad"])
      expect(() => parse({ DATABASE_POOL_SIZE: value })).toThrow("DATABASE_POOL_SIZE");
  });
  test("one error lists every invalid variable", () => {
    expect(() => parseServerEnvironment({ BETTER_AUTH_SECRET: "short", SMTP_PORT: "bad" })).toThrow(
      expect.objectContaining({
        message: expect.stringMatching(
          /BETTER_AUTH_SECRET[\s\S]*DATABASE_URL[\s\S]*SMTP_HOST[\s\S]*SMTP_PORT[\s\S]*EMAIL_FROM/,
        ),
      }),
    );
  });

  test("trusts the app origins and local admin origins once each", () => {
    expect(
      parse({
        SUBSTRATE_WEB_URL: "https://app.example.com",
        FRONTEND_ORIGINS: "https://admin.example.com, https://app.example.com",
      }).trustedOrigins,
    ).toEqual([
      "substrate-mobile://",
      "substrate-dev:/",
      "https://app.example.com",
      "http://localhost:3001",
      "https://desktop.substrate.local",
      "http://localhost:3002",
      "http://127.0.0.1:3002",
      "https://admin.example.com",
    ]);
  });

  test("production trusts the explicit admin frontend origin without trusting local admin servers", () => {
    const origins = parse({
      ...production,
      FRONTEND_ORIGINS: "https://admin.substrateco.xyz",
    }).trustedOrigins;
    expect(origins).toContain("https://admin.substrateco.xyz");
    expect(origins).not.toContain("http://localhost:3002");
    expect(origins).not.toContain("http://127.0.0.1:3002");
  });

  test("production trusts only production desktop callbacks", () => {
    expect(parse(production).trustedOrigins).toContain("substrate-mobile://");
    expect(parse(production).trustedOrigins).not.toContain("http://localhost:8081");
    expect(parse({}).trustedOrigins).not.toContain("exp://");
    expect(parse({ FRONTEND_ORIGINS: "http://localhost:8081" }).trustedOrigins).toContain(
      "http://localhost:8081",
    );
    expect(parse(production).desktopScheme).toBe("substrate");
    expect(parse(production).trustedOrigins).toContain("substrate:/");
    expect(parse(production).trustedOrigins).not.toContain("substrate-dev:/");
    expect(parse({}).desktopScheme).toBe("substrate-dev");
    expect(parse({}).trustedOrigins).not.toContain("substrate:/");
  });

  test("binds the explicit server port independently of the public API origin", () => {
    expect(parse({ SUBSTRATE_API_URL: "https://api.example.com", SERVER_PORT: "8080" }).port).toBe(
      8080,
    );
  });

  test("web, API and frontend origins must be explicit origins", () => {
    for (const value of [
      "*",
      "null",
      "https://*.example.com",
      "https://app.example.com/path",
      "https://app.example.com/",
      "https://app.example.com?x=1",
      "https://user:pass@app.example.com",
      "file://desktop",
    ]) {
      for (const key of ["SUBSTRATE_WEB_URL", "SUBSTRATE_API_URL", "FRONTEND_ORIGINS"])
        expect(() => parse({ [key]: value })).toThrow("explicit HTTP or HTTPS origins");
    }
    expect(() => parse({ FRONTEND_ORIGINS: "https://app.example.com," })).toThrow(
      "explicit HTTP or HTTPS origins",
    );
  });

  test("Microsoft remains optional but needs both credentials when configured", () => {
    expect(parse({}).calendarProviders.microsoft).toBeUndefined();
    for (const key of ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"])
      expect(() => parse({ [key]: "value" })).toThrow(
        "MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET",
      );
    expect(
      parse({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" }).calendarProviders.google,
    ).toEqual({ clientId: "id", clientSecret: "secret" });
    expect(
      parse({ MICROSOFT_CLIENT_ID: "id", MICROSOFT_CLIENT_SECRET: "secret" }).calendarProviders
        .microsoft,
    ).toEqual({ clientId: "id", clientSecret: "secret", tenantId: "common" });
    expect(() => parse({ MICROSOFT_TENANT_ID: "https://login.example" })).toThrow(
      "MICROSOFT_TENANT_ID",
    );
  });

  test("passes Web Push credentials and validates its subject", () => {
    const vapid = {
      VAPID_PUBLIC_KEY: "public",
      VAPID_PRIVATE_KEY: "private",
      VAPID_SUBJECT: "https://substrate.example",
    };
    expect(parse(vapid).push).toEqual({
      publicKey: "public",
      privateKey: "private",
      subject: "https://substrate.example",
    });
    expect(parse({ ...vapid, VAPID_SUBJECT: "mailto:ops@substrate.example" }).push.subject).toBe(
      "mailto:ops@substrate.example",
    );
    expect(() => parse({ ...vapid, VAPID_SUBJECT: "http://substrate.example" })).toThrow(
      "VAPID_SUBJECT",
    );
  });

  test("Stripe is optional in development, required in production, and set as one group", () => {
    const stripe = {
      STRIPE_SECRET_KEY: "sk_test_example",
      STRIPE_WEBHOOK_SECRET: "whsec_example",
      STRIPE_SEAT_PRICE_ID: "price_example",
    };
    expect(parse({}).stripe).toBeUndefined();
    expect(parse(stripe).stripe).toEqual({
      secretKey: "sk_test_example",
      webhookSecret: "whsec_example",
      seatPriceId: "price_example",
    });
    for (const key of Object.keys(stripe))
      expect(() => parse({ ...stripe, [key]: "" })).toThrow("together");
    for (const key of Object.keys(stripe))
      expect(() => parse({ ...production, [key]: "" })).toThrow(`${key}: Required in production`);
    // A production start without Stripe names each missing variable once, with all three.
    let error = "";
    try {
      parse({
        ...production,
        STRIPE_SECRET_KEY: "",
        STRIPE_WEBHOOK_SECRET: "",
        STRIPE_SEAT_PRICE_ID: "",
      });
    } catch (caught) {
      error = String(caught);
    }
    const lines = error.split("\n").filter((line) => line.includes("STRIPE_"));
    expect(lines.map((line) => line.trim().split(":")[0])).toEqual(Object.keys(stripe));
    for (const line of lines)
      expect(line).toContain("STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_SEAT_PRICE_ID");
    expect(() => parse({ ...stripe, STRIPE_SECRET_KEY: "pk_test_example" })).toThrow(
      "STRIPE_SECRET_KEY",
    );
  });

  test("production requires a dedicated Stripe portal and passes it to the adapter", () => {
    expect(() => parse({ ...production, STRIPE_PORTAL_CONFIGURATION_ID: "" })).toThrow(
      "STRIPE_PORTAL_CONFIGURATION_ID: Required in production",
    );
    expect(parse(production).stripe?.portalConfigurationId).toBe("bpc_substrate");
    expect(() => parse({ ...production, STRIPE_PORTAL_CONFIGURATION_ID: "price_wrong" })).toThrow(
      "STRIPE_PORTAL_CONFIGURATION_ID",
    );
  });

  test("automatic deletion of locked workspaces is off unless explicitly turned on, also in production", () => {
    expect(parse({}).deleteLockedOrganizations).toBe(false);
    expect(parse(production).deleteLockedOrganizations).toBe(false);
    expect(parse({ SUBSTRATE_DELETE_LOCKED_ORGANIZATIONS: "0" }).deleteLockedOrganizations).toBe(
      false,
    );
    expect(parse({ SUBSTRATE_DELETE_LOCKED_ORGANIZATIONS: "1" }).deleteLockedOrganizations).toBe(
      true,
    );
    expect(() => parse({ SUBSTRATE_DELETE_LOCKED_ORGANIZATIONS: "true" })).toThrow(
      "SUBSTRATE_DELETE_LOCKED_ORGANIZATIONS",
    );
  });

  test.each([
    ["SUBSTRATE_WINDOWS_DOWNLOAD_URL", "windowsDownloadURL"],
    ["SUBSTRATE_MAC_DOWNLOAD_URL", "macDownloadURL"],
    ["SUBSTRATE_MAC_X64_DOWNLOAD_URL", "macX64DownloadURL"],
  ] as const)("the %s installer link must be HTTPS without credentials", (key, field) => {
    expect(parse({ [key]: "https://downloads.example.test/Substrate" })[field]).toBe(
      "https://downloads.example.test/Substrate",
    );
    for (const value of [
      "http://downloads.example.test/setup.exe",
      "javascript:alert(1)",
      "https://user:password@downloads.example.test/setup.exe",
      "//downloads.example.test/setup.exe",
    ])
      expect(() => parse({ [key]: value })).toThrow("HTTPS");
  });
});
