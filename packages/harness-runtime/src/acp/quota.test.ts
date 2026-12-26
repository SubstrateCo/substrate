import { HarnessError } from "../errors.ts";
import { open } from "./adapter-test-support.ts";
import { acpProfiles } from "./profiles.ts";
import { quotaFailure, quotaSnapshot } from "./quota.ts";
import { expect, test } from "bun:test";

test("quota errors retain reset information through the native error wrapper", () => {
  const data = { poolId: "plan", meterId: "weekly", resetsAt: "2026-12-18T09:00:00Z" };
  expect(
    quotaFailure(
      new HarnessError("native-request", "Limit reached", {
        cause: { code: -32003, data },
      }),
    ),
  ).toEqual(data);
  expect(quotaFailure({ code: -32003 })).toEqual({});
  expect(quotaFailure({ code: -32003, data: "not structured" })).toEqual({});
  expect(quotaFailure({ code: 429, message: "Too many requests" })).toBeUndefined();
});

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

test.each(["claude", "codex", "opencode"] as const)(
  "%s does not classify provider-specific limits but retains standard ACP quota errors",
  (harness) => {
    expect(
      quotaFailure(
        { code: 429, message: "RESOURCE_EXHAUSTED (code 429)" },
        acpProfiles[harness].quota,
      ),
    ).toBeUndefined();
    expect(
      quotaFailure({ code: -32003, data: { meterId: "weekly" } }, acpProfiles[harness].quota),
    ).toEqual({ meterId: "weekly" });
  },
);

test("quota normalization removes metadata and nulls without filling missing measurements", () => {
  expect(
    quotaSnapshot({
      pools: [
        {
          poolId: "credits",
          state: null,
          _meta: { secret: "not forwarded" },
          meters: [{ meterId: "balance", remaining: 12, unit: "credits", usedPercent: null }],
        },
      ],
    }),
  ).toEqual({
    pools: [
      { poolId: "credits", meters: [{ meterId: "balance", remaining: 12, unit: "credits" }] },
    ],
  });
});

test.each([1, 2])(
  "v%i reads advertised quota and replaces it with connection-wide notifications",
  async (version) => {
    const initial = {
      pools: [{ poolId: "plan", meters: [{ meterId: "weekly", usedPercent: 40 }] }],
    };
    const f = await open({
      protocolVersions: [version],
      agentCapabilities: { quota: {} },
      v2: { capabilities: { session: {}, quota: {} } },
      quota: initial,
      defaultTurn: [{ quota: { pools: [] } }],
    });
    try {
      expect(f.calls("quota/status")).toEqual([{}]);
      expect(f.events.find(({ body }) => body.type === "quota.updated")).toMatchObject({
        scope: "session",
        body: { snapshot: initial },
      });
      expect(
        (await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" })).status,
      ).toBe("completed");
      expect(f.events.filter(({ body }) => body.type === "quota.updated").at(-1)).toMatchObject({
        scope: "session",
        body: { snapshot: { pools: [] } },
      });
    } finally {
      await f.adapter.disconnect();
    }
    expect(f.events.filter(({ body }) => body.type === "quota.updated").at(-1)).toMatchObject({
      body: { snapshot: null },
    });
  },
);

test.each([1, 2])(
  "v%i preserves quota refusal details even without snapshot support",
  async (version) => {
    const failure = { poolId: "plan", meterId: "weekly", resetsAt: "2026-12-18T09:00:00Z" };
    const f = await open({ protocolVersions: [version], promptQuotaFailure: failure });
    try {
      expect(f.calls("quota/status")).toEqual([]);
      expect(
        await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" }),
      ).toMatchObject({
        status: "failed",
        quotaFailure: failure,
      });
    } finally {
      await f.adapter.disconnect();
    }
  },
);

test("v2 retains quota details from the terminal idle error", async () => {
  const failure = { meterId: "weekly", resetsAt: "2026-12-18T09:00:00Z" };
  const f = await open({
    protocolVersions: [2],
    defaultTurn: [
      {
        state: {
          state: "idle",
          stopReason: "error",
          error: { code: -32003, message: "Weekly limit", data: failure },
        },
      },
    ],
  });
  try {
    expect(
      await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" }),
    ).toMatchObject({
      status: "failed",
      error: "Weekly limit",
      quotaFailure: failure,
    });
  } finally {
    await f.adapter.disconnect();
  }
});
