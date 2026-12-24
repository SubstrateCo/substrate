import {
  meetingUsageConfig,
  runMeetingUsage,
  type MeetingUsageClaim,
  type MeetingUsageSnapshot,
  type MeetingUsageStore,
} from "./meeting-usage";
import { expect, mock, test } from "bun:test";
import { rejects } from "node:assert/strict";

function fixture() {
  const source = { accountId: "account", appId: "app", turnKeyId: "" };
  const claim: MeetingUsageClaim = { ...source, day: "2026-12-07", leaseId: crypto.randomUUID() };
  let pending = true;
  const store: MeetingUsageStore = {
    claim: mock(async () => (pending ? claim : undefined)),
    context: mock(async () => ({
      sessions: [{ sessionId: "session", organizationId: "org" }],
      organizationIds: ["org"],
    })),
    finish: mock(async () => {
      pending = false;
    }),
    release: mock(async () => {}),
  };
  const analytics = {
    sfu: mock(async (): Promise<MeetingUsageSnapshot> => ({
      day: claim.day,
      service: "sfu",
      resourceId: "app",
      samples: [{ subjectId: "", mediaType: "", egressBytes: 0, ingressBytes: 0 }],
    })),
    turn: mock(async (): Promise<MeetingUsageSnapshot> => {
      throw new Error("TURN unavailable");
    }),
  };
  const send = mock(async () => {});
  const options = { now: () => Date.parse("2026-12-09T02:00:00Z"), send };
  return { source, store, analytics, options, pending: () => pending };
}

test("one cron execution reports settled usage then returns without a scheduling loop", async () => {
  const f = fixture();
  expect(await runMeetingUsage(f.source, f.store, f.analytics, f.options)).toEqual({ reports: 1 });
  expect(f.store.claim).toHaveBeenCalledWith(
    f.source,
    "2026-12-07",
    new Date("2026-12-09T02:00:00Z"),
  );
  expect(f.options.send).toHaveBeenCalledTimes(1);
  expect(f.pending()).toBe(false);
  expect(f.analytics.sfu).toHaveBeenCalledTimes(1);
  expect(f.analytics.turn).toHaveBeenCalledTimes(0);
  expect(await runMeetingUsage(f.source, f.store, f.analytics, f.options)).toEqual({ reports: 0 });
  expect(f.analytics.sfu).toHaveBeenCalledTimes(1);
});

test("a failed provider request keeps attribution and propagates failure for Railway retries", async () => {
  const f = fixture();
  f.analytics.sfu.mockImplementation(async () => {
    throw new Error("provider unavailable");
  });
  await rejects(runMeetingUsage(f.source, f.store, f.analytics, f.options), /provider unavailable/);
  expect(f.pending()).toBe(true);
  expect(f.options.send).toHaveBeenCalledTimes(0);
  expect(f.store.release).toHaveBeenCalledTimes(1);
});

test("a failed PostHog delivery never advances the cursor or removes attribution", async () => {
  const f = fixture();
  f.options.send.mockImplementation(async () => {
    throw new Error("PostHog unavailable");
  });
  await rejects(runMeetingUsage(f.source, f.store, f.analytics, f.options), /PostHog unavailable/);
  expect(f.pending()).toBe(true);
  expect(f.store.release).toHaveBeenCalledTimes(1);
});

test("a failed TURN query does not send a partial SFU report or advance the day", async () => {
  const f = fixture();
  await rejects(
    runMeetingUsage({ ...f.source, turnKeyId: "key" }, f.store, f.analytics, f.options),
    /TURN unavailable/,
  );
  expect(f.pending()).toBe(true);
  expect(f.options.send).toHaveBeenCalledTimes(0);
});

test("meeting analytics refuses missing, legacy and cross-service credentials", () => {
  const env = {
    CLOUDFLARE_ACCOUNT_ID: "account",
    CLOUDFLARE_ANALYTICS_API_TOKEN: "analytics-token",
    CLOUDFLARE_SFU_APP_ID: "app",
    POSTHOG_API_KEY: "phc_test",
  };
  expect(() => meetingUsageConfig(env)).toThrow("MEETING_ANALYTICS_DATABASE_URL");
  for (const value of [" ", "postgres://private/db", "https://analytics@private/db"])
    expect(() => meetingUsageConfig({ ...env, MEETING_ANALYTICS_DATABASE_URL: value })).toThrow(
      "MEETING_ANALYTICS_DATABASE_URL",
    );
  for (const key of ["DATABASE_URL", "MIGRATION_DATABASE_URL", "RUNTIME_DATABASE_URL"]) {
    const mixed = { ...env, [key]: "postgres://other@private/database" };
    expect(() => meetingUsageConfig(mixed)).toThrow(key);
    expect(() =>
      meetingUsageConfig({ ...mixed, MEETING_ANALYTICS_DATABASE_URL: "postgres://a@host/db" }),
    ).toThrow(key);
  }
});

test("the standalone function needs no SFU or TURN secret", () => {
  expect(() => meetingUsageConfig({})).toThrow("CLOUDFLARE_ANALYTICS_API_TOKEN");
  expect(() =>
    meetingUsageConfig({
      MEETING_ANALYTICS_DATABASE_URL: "postgres://analytics@private/database",
      CLOUDFLARE_ACCOUNT_ID: "account",
      CLOUDFLARE_ANALYTICS_API_TOKEN: "analytics-token",
      CLOUDFLARE_SFU_APP_ID: "app",
      POSTHOG_API_KEY: " ",
    }),
  ).toThrow("POSTHOG_API_KEY");
  expect(
    meetingUsageConfig({
      MEETING_ANALYTICS_DATABASE_URL: "postgres://analytics@private/database",
      CLOUDFLARE_ACCOUNT_ID: "account",
      CLOUDFLARE_ANALYTICS_API_TOKEN: "analytics-token",
      CLOUDFLARE_SFU_APP_ID: "app",
      POSTHOG_API_KEY: "phc_test",
    }),
  ).toEqual({
    databaseURL: "postgres://analytics@private/database",
    apiToken: "analytics-token",
    posthogApiKey: "phc_test",
    source: { accountId: "account", appId: "app", turnKeyId: "" },
  });
});

test("attribution is retained until PostHog acknowledges the report", async () => {
  const f = fixture();
  const sending = Promise.withResolvers<void>();
  const accepted = Promise.withResolvers<void>();
  f.options.send.mockImplementation(async () => {
    sending.resolve();
    await accepted.promise;
  });
  const execution = runMeetingUsage(f.source, f.store, f.analytics, f.options);
  await sending.promise;
  expect(f.pending()).toBe(true);
  accepted.resolve();
  expect(await execution).toEqual({ reports: 1 });
  expect(f.pending()).toBe(false);
});
