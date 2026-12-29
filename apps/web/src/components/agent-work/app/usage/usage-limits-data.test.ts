import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { QuotaMeter } from "@substrate/contracts/harness-runtime";

import {
  limitsDeviceGroups,
  limitsGroups,
  limitsMeterTone,
  limitsMeterWarning,
  limitsRemainingPercent,
  limitsResetLabel,
  summarizeDeviceLimits,
} from "./usage-limits-data";
import { describe, expect, test } from "bun:test";

const meter = (fields: Partial<QuotaMeter>): QuotaMeter => ({ meterId: "session", ...fields });
const now = Date.parse("2026-12-27T12:00:00Z");
const status = (userAgentId: string): AgentStatusView => ({
  userAgentId,
  agent: { actorId: userAgentId, name: userAgentId },
  harness: "codex",
  state: "idle",
  queuedCount: 0,
  liveConversationId: null,
  liveThreadId: null,
  activity: null,
  updatedAt: "2026-12-27T12:00:00Z",
  device: null,
  refreshInMs: null,
  quota: {
    receivedAt: "2026-12-27T12:00:00Z",
    pools: [{ poolId: "same-opaque-id", meters: [meter({ usedPercent: 83 })] }],
  },
});

describe("provider limits", () => {
  test("a cached local sign-in and quota never replace a different desktop's report", () => {
    const remote = status("remote");
    const local = {
      accounts: [{ label: "Current" }],
      quota: { receivedAt: "2026-12-27T12:05:00Z", pools: remote.quota!.pools },
    };
    const agents = ["remote", "home"].map((id) => ({ id, harness: "codex" as const }));
    const quotas = new Map([["codex" as const, local]]);
    const home = new Set(["home"]);
    const group = limitsGroups(agents, [remote], home, quotas)[0]!;
    expect(group.reports.map((report) => report.status)).toEqual([
      remote,
      { local: true, device: null, quota: local.quota },
    ]);
    expect(limitsGroups(agents, [remote], new Set(), quotas)[0]!.local).toBeUndefined();
  });

  test("an empty report cannot hide another agent's current report on the same desktop", () => {
    const device = { id: "home", name: "Laptop", online: true };
    const reported = { ...status("one"), device };
    const empty = {
      ...status("two"),
      device,
      quota: { receivedAt: "2026-12-27T12:05:00Z", pools: [] },
    };
    const agents = [reported, empty].map(({ userAgentId }) => ({
      id: userAgentId,
      harness: "codex" as const,
    }));
    expect(limitsGroups(agents, [reported, empty])[0]!.reports[0]!.status).toBe(reported);
    expect(limitsGroups(agents.toReversed(), [reported, empty])[0]!.reports[0]!.status).toBe(
      reported,
    );
  });
  test("shows the latest allowance per provider and home desktop across agents", () => {
    const laptop = { id: "home", name: "Laptop", online: true };
    const older = { ...status("one"), device: laptop };
    const newer = {
      ...status("two"),
      device: laptop,
      quota: {
        receivedAt: "2026-12-27T12:05:00Z",
        pools: [{ poolId: "plan", meters: [meter({ usedPercent: 42 })] }],
      },
    };
    const other = { ...status("three"), device: { ...laptop, id: "other" } };
    const claude = { ...status("four"), harness: "claude" as const, device: laptop };
    const missing = { ...status("five"), device: laptop, quota: null };
    const reports = [older, other, newer, claude, missing];
    const agents = reports.map(({ userAgentId, harness }) => ({
      id: userAgentId,
      harness: harness!,
    }));
    const groups = limitsGroups(agents, reports);
    expect(groups[0]!.reports.map((report) => report.status)).toEqual([newer, other]);
    expect(groups[1]!.reports.map((report) => report.status)).toEqual([claude]);
  });

  test("groups by reported harness without merging identical agent-specific allowances", () => {
    const reports = [status("one"), status("two")];
    const result = limitsGroups(
      [
        { id: "one", harness: "claude" },
        { id: "two", harness: "codex" },
        { id: "missing", harness: "claude" },
      ],
      reports,
    );
    expect(result.map((group) => group.harness)).toEqual(["codex", "claude"]);
    expect(result[0]!.reports.map((report) => report.status?.quota)).toEqual(
      reports.map((report) => report.quota),
    );
    expect(result[1]!.reports[0]!.status).toBeUndefined();
  });

  test("converts used percentages into remaining and preserves zero reports", () => {
    expect(limitsRemainingPercent(meter({ usedPercent: 83 }))).toBe(17);
    expect(limitsRemainingPercent(meter({ usedPercent: 0 }))).toBe(100);
    expect(limitsRemainingPercent(meter({ usedPercent: 110 }))).toBe(0);
    expect(limitsRemainingPercent(meter({ remaining: 0, limit: 100 }))).toBe(0);
    expect(limitsRemainingPercent(meter({ remaining: 140, limit: 100 }))).toBe(100);
  });

  test("uses reported amounts only with a positive denominator and keeps units independent", () => {
    expect(limitsRemainingPercent(meter({ remaining: 75, limit: 300, unit: "USD" }))).toBe(25);
    expect(limitsRemainingPercent(meter({ used: 150, limit: 200, unit: "tokens" }))).toBe(25);
    expect(limitsRemainingPercent(meter({ remaining: 10 }))).toBeNull();
    expect(limitsRemainingPercent(meter({ used: 0, limit: 0 }))).toBeNull();
    expect(limitsRemainingPercent(meter({}))).toBeNull();
    expect(limitsRemainingPercent(meter({ usedPercent: Number.NaN }))).toBeNull();
  });

  test("does not replenish an expired report or invent a reset time", () => {
    expect(limitsResetLabel("2026-12-27T14:08:00Z", now)).toBe("Resets in 2h 8m");
    expect(limitsResetLabel("2027-01-03T04:00:00Z", now)).toBe("Resets in 6d 16h");
    expect(limitsResetLabel("2026-12-27T12:00:01Z", now)).toBe("Resets in 1m");
    expect(limitsResetLabel("2026-12-27T12:00:00Z", now)).toBe("Reset passed · awaiting report");
    expect(limitsResetLabel(undefined, now)).toBe("Reset not reported");
    expect(
      limitsRemainingPercent(meter({ usedPercent: 83, resetsAt: "2026-12-26T00:00:00Z" })),
    ).toBe(17);
  });

  test("keeps provider warnings even when a percentage has not been reported", () => {
    expect(limitsMeterWarning(meter({ status: "warning" }), false)).toBe("Near limit");
    expect(limitsMeterWarning(meter({}), true)).toBe("Limit reached");
    expect(limitsMeterWarning(meter({ usedPercent: 95 }), false)).toBe("Near limit");
    expect(limitsMeterWarning(meter({ usedPercent: 20 }), false)).toBeNull();
    expect(limitsMeterWarning(meter({ used: 95, limit: 100 }), false)).toBe("Near limit");
  });

  test("colors remaining allowance at the same thresholds as file storage", () => {
    expect(limitsMeterTone(meter({ usedPercent: 89.9 }), false)).toBe("primary");
    expect(limitsMeterTone(meter({ usedPercent: 90 }), false)).toBe("warning");
    expect(limitsMeterTone(meter({ remaining: 5.1, limit: 100 }), false)).toBe("warning");
    expect(limitsMeterTone(meter({ remaining: 5, limit: 100 }), false)).toBe("destructive");
    expect(limitsMeterTone(meter({ usedPercent: 100 }), false)).toBe("destructive");
    expect(limitsMeterTone(meter({ status: "exceeded" }), false)).toBe("destructive");
    expect(limitsMeterTone(meter({ usedPercent: 10 }), true)).toBe("destructive");
    expect(limitsMeterTone(meter({ status: "warning" }), false)).toBe("warning");
    expect(limitsMeterTone(meter({ remaining: 5 }), false)).toBe("primary");
  });

  test("filters limits by device and harness, groups by device, and summarizes cross-device warnings", () => {
    const mac = { id: "dev-mac", name: "Office Mac", online: true };
    const vps = { id: "dev-vps", name: "Build VPS", online: true };
    const laptop = { id: "dev-laptop", name: "Travel Laptop", online: false };
    const reports: AgentStatusView[] = [
      {
        ...status("a1"),
        harness: "codex",
        device: mac,
        quota: {
          receivedAt: "2026-12-27T12:00:00Z",
          pools: [{ poolId: "plan", meters: [meter({ usedPercent: 92 })] }],
        },
      },
      {
        ...status("a2"),
        harness: "claude",
        device: mac,
        quota: {
          receivedAt: "2026-12-27T12:00:00Z",
          pools: [{ poolId: "plan", meters: [meter({ usedPercent: 20 })] }],
        },
      },
      {
        ...status("a3"),
        harness: "codex",
        device: vps,
        quota: {
          receivedAt: "2026-12-27T12:00:00Z",
          pools: [{ poolId: "plan", state: "exhausted", meters: [meter({ usedPercent: 100 })] }],
        },
      },
      {
        ...status("a4"),
        harness: "claude",
        device: laptop,
        quota: null,
      },
    ];
    const agents = reports.map(({ userAgentId, harness }) => ({
      id: userAgentId,
      harness: harness!,
    }));

    const byDevice = limitsDeviceGroups(agents, reports);
    expect(byDevice.map((group) => [group.deviceName, group.online, group.reports.length])).toEqual(
      [
        ["Build VPS", true, 1],
        ["Office Mac", true, 2],
        ["Travel Laptop", false, 1],
      ],
    );
    expect(summarizeDeviceLimits(byDevice)).toEqual({
      totalDevices: 3,
      onlineDevices: 2,
      warningCount: 1,
      exhaustedCount: 1,
    });

    const filtered = limitsGroups(agents, reports, undefined, undefined, {
      device: { operator: "is", values: ["dev-mac"] },
      harness: { operator: "is not", values: ["claude"] },
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.harness).toBe("codex");
    expect(filtered[0]!.reports.map((report) => report.key)).toEqual(["dev-mac"]);
  });
});
