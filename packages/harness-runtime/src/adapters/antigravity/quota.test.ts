import { open } from "../../acp/adapter-test-support.ts";
import type { AcpLaunch } from "../../acp/api.ts";
import { acpProfiles } from "../../acp/profiles.ts";
import { quotaFallback } from "../../acp/quota-fallback.ts";
import { quotaFailure } from "../../acp/quota.ts";
import { HarnessError } from "../../errors.ts";
import {
  canReadAntigravityQuota,
  parseAntigravityQuota,
  parseAntigravityAccount,
} from "./quota.ts";
import { expect, test } from "bun:test";

test("Antigravity classifies provider quota failures without an ACP quota capability", () => {
  expect(
    quotaFailure(
      new HarnessError("native-request", "Provider error", {
        cause: {
          code: -32603,
          message: "RESOURCE_EXHAUSTED (code 429): quotaResetTimeStamp:2026-12-18T09:00:00Z}",
        },
      }),
      acpProfiles.antigravity.quota,
    ),
  ).toEqual({ resetsAt: "2026-12-18T09:00:00.000Z" });
  expect(quotaFailure({ code: 429 }, acpProfiles.antigravity.quota)).toEqual({});
  expect(
    quotaFailure({ code: 500, message: "Missing credentials" }, acpProfiles.antigravity.quota),
  ).toBeUndefined();
});

const launch: AcpLaunch = {
  harness: "antigravity",
  command: "agy",
  args: ["acp"],
  version: "1.6.0",
};
const stdout = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      email: "owner@example.invalid",
      groups: [
        {
          name: "private plan label",
          buckets: [
            { id: "gemini-weekly", remaining_fraction: 0.25, reset_time: "2026-12-18T09:00:00Z" },
            { id: "gemini-5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
            { id: "3p-weekly" },
            { id: "3p-5h", remaining_fraction: 0 },
            { id: "private bucket label", remaining_fraction: 0 },
          ],
        },
      ],
    },
  },
});

test("Antigravity login status exposes only a confirmed email for display", () => {
  expect(parseAntigravityAccount("Signed in as me@example.com (Google OAuth).\r\n")).toEqual({
    label: "me@example.com",
    email: "me@example.com",
    active: true,
  });
  expect(parseAntigravityAccount("Sign in failed for me@example.com")).toBeUndefined();
  expect(parseAntigravityAccount("Signed in as secret (Google OAuth).")).toBeUndefined();
});

test("the CLI fallback exposes only known meters, fractions and valid resets", () => {
  expect(parseAntigravityQuota(stdout)).toEqual({
    pools: [
      {
        poolId: "gemini",
        label: "Gemini",
        meters: [
          {
            meterId: "gemini-weekly",
            label: "Weekly",
            window: "weekly",
            usedPercent: 75,
            resetsAt: "2026-12-18T09:00:00.000Z",
          },
          { meterId: "gemini-5h", label: "Five-hour", window: "5h", usedPercent: 0 },
        ],
      },
      {
        poolId: "claude-gpt",
        label: "Claude and GPT",
        meters: [{ meterId: "3p-5h", label: "Five-hour", window: "5h", usedPercent: 100 }],
      },
    ],
  });
  expect(parseAntigravityQuota('{"status":"ERROR"}')).toBeUndefined();
  expect(parseAntigravityQuota("Sign in first.")).toBeUndefined();
});

test("the CLI fallback skips old versions and launches that might use a different account", () => {
  expect(canReadAntigravityQuota(launch, {})).toBe(true);
  expect(canReadAntigravityQuota({ ...launch, version: "1.5.21" }, {})).toBe(false);
  expect(canReadAntigravityQuota({ ...launch, args: ["acp", "--gemini-dir", "profile"] }, {})).toBe(
    false,
  );
  expect(canReadAntigravityQuota(launch, { Gemini_Home: "profile" })).toBe(false);
  expect(canReadAntigravityQuota(launch, { GEMINI_API_KEY: "fixture" })).toBe(false);
});

test.each(["claude", "codex", "opencode"] as const)(
  "%s does not use the provider CLI quota fallback",
  (harness) => {
    expect(quotaFallback({ ...launch, harness }, {})).toBeUndefined();
  },
);

test("sessions share an in-flight fallback and do not wait for it to turn", async () => {
  const usage = Promise.withResolvers<string>();
  let requests = 0;
  const usageCommand = () => {
    requests += 1;
    return usage.promise;
  };
  const first = await open({}, { launch }, {}, { usageCommand });
  const second = await open({}, { launch }, {}, { usageCommand });
  try {
    expect(first.calls("quota/status")).toEqual([]);
    expect(
      await first.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" }),
    ).toMatchObject({ status: "completed" });
    const updated = second.next("quota.updated");
    await first.adapter.disconnect();
    usage.resolve(stdout);
    expect(await updated).toMatchObject({ snapshot: parseAntigravityQuota(stdout) });
    expect(
      await second.adapter.turn({ inputIds: ["b"], text: "go" }, { mode: "interactive" }),
    ).toMatchObject({ status: "completed" });
    expect(requests).toBe(1);
    expect(first.events.filter(({ body }) => body.type === "quota.updated")).toEqual([]);
  } finally {
    usage.resolve(stdout);
    await Promise.all([first.adapter.disconnect(), second.adapter.disconnect()]);
  }
});

test("closing the last session aborts its unfinished CLI usage read", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const f = await open(
    {},
    { launch },
    {},
    {
      usageCommand: (_, signal) =>
        new Promise((_, reject) => {
          started.resolve(signal);
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    },
  );
  const signal = await started.promise;
  await f.adapter.disconnect();
  expect(signal.aborted).toBe(true);
  expect(f.events.some(({ body }) => body.type === "quota.updated")).toBe(false);
});

test("advertised ACP quota takes precedence over the Antigravity CLI fallback", async () => {
  const quota = { pools: [{ poolId: "plan", meters: [{ meterId: "weekly", usedPercent: 40 }] }] };
  let requests = 0;
  const f = await open(
    { agentCapabilities: { quota: {} }, quota },
    { launch },
    {},
    {
      usageCommand: async () => {
        requests += 1;
        return stdout;
      },
    },
  );
  try {
    expect(f.events.find(({ body }) => body.type === "quota.updated")?.body).toMatchObject({
      snapshot: quota,
    });
    expect(requests).toBe(0);
  } finally {
    await f.adapter.disconnect();
  }
});

test("a refusal keeps normalized Antigravity usage without implying quota exhaustion", async () => {
  const f = await open(
    {
      protocolVersions: [1],
      stopReason: "refusal",
      promptUsage: {
        inputTokens: 2181,
        cachedReadTokens: 12_119,
        totalTokens: 14_323,
        outputTokens: 23,
        thoughtTokens: 19,
      },
    },
    { launch },
  );
  try {
    const result = await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    expect(result.quotaFailure).toBeUndefined();
    expect(result).toMatchObject({
      status: "failed",
      stopReason: "refusal",
      usage: {
        inputTokens: 14_300,
        cachedInputTokens: 12_119,
        totalTokens: 14_323,
        outputTokens: 23,
        reasoningTokens: 19,
      },
    });
  } finally {
    await f.adapter.disconnect();
  }
});
