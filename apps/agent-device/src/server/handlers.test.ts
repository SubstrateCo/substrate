import { fixture } from "../harness/controller/test-support.ts";
import { createDeviceHandlers } from "./handlers.ts";
import type { ClientSession } from "./sessions.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

type HandlerDeps = Parameters<typeof createDeviceHandlers>[0];
type PartialPorts<T> = {
  [K in keyof T]?: T[K] extends (...args: never[]) => infer _R
    ? T[K]
    : T[K] extends object
      ? PartialPorts<T[K]>
      : T[K];
};
function makeHandlers(partial: PartialPorts<HandlerDeps>): ReturnType<typeof createDeviceHandlers> {
  // SAFETY: each unit test supplies the complete port slice exercised by the handlers it invokes.
  return createDeviceHandlers(partial as HandlerDeps);
}
function makeSession(organizationIds: string[]): ClientSession {
  // SAFETY: unit tests exercise only organization grant checks; HTTP auth validates all other fields.
  return { organizationIds } as ClientSession;
}

test("harnessStatus on a fresh daemon detects harnesses without a prior turn or manual sync", async () => {
  const harness = fixture();
  const handlers = makeHandlers({ harness: harness.controller });
  const session = makeSession(["org-1"]);
  try {
    expect(await handlers.harnessStatus({ organizationId: "org-1" }, session)).toMatchObject([
      { harness: "codex", available: true },
    ]);
    await harness.controller.disconnect();
    expect(await handlers.harnessStatus({ organizationId: "org-1" }, session)).toMatchObject([
      { harness: "codex", available: true },
    ]);
  } finally {
    await harness.controller.disconnect();
  }
});

test("historical transcripts survive an agent move and require local run evidence in the session's organization", async () => {
  const agentId = crypto.randomUUID();
  const turnId = crypto.randomUUID();
  let local = true;
  const authorized: string[] = [];
  const handlers = makeHandlers({
    authority: {
      requireOrganization: (id: string) => {
        authorized.push(id);
      },
      catalogFor: async () => {
        throw new Error("Moved agent must not require current home ownership.");
      },
    },
    host: {
      store: {
        turnRuns: {
          forTurn: async (org: string, id: string) =>
            local && org === "org" && id === turnId
              ? [
                  {
                    organizationId: "org",
                    userAgentId: agentId,
                    turnId,
                    attempt: 1,
                    sessionId: "session",
                    epoch: 1,
                    envelope: "",
                    prefixHash: "",
                    memoryCursor: null,
                    memoryReview: null,
                    eventCount: 1,
                    createdAt: 0,
                  },
                ]
              : [],
        },
        events: {
          list: async () => [
            {
              turnId,
              attempt: 1,
              seq: 1,
              itemId: null,
              kind: "text",
              data: { text: "Historic work" },
              createdAt: new Date(0).toISOString(),
            },
          ],
        },
      },
    },
  });
  const session = makeSession(["org"]);
  const input = { organizationId: "org", agentId, turnId };
  expect((await handlers.runs(input, session)).entries).toMatchObject([
    { userAgentId: agentId, turnId },
  ]);
  expect((await handlers.transcripts(input, session)).entries).toHaveLength(1);
  expect((await handlers.runEvents({ ...input, attempt: 1 }, session)).entries).toHaveLength(1);
  await rejects(
    handlers.transcripts({ ...input, agentId: crypto.randomUUID() }, session),
    /agent mismatch/,
  );
  await rejects(
    handlers.transcripts({ ...input, organizationId: "other" }, session),
    /access denied/,
  );
  local = false;
  await rejects(handlers.transcripts(input, session), /Local turn not found/);
  expect(authorized).toEqual(["org", "org", "org", "org", "org"]);
});

test("usage reads its bounded organization window and prices actual router and newer model IDs through the injected cache", async () => {
  const reads: { organizationId: string; start: number; end: number }[] = [];
  const prices: string[][] = [];
  const now = Date.now();
  const handlers = makeHandlers({
    host: {
      store: {
        events: {
          usage: async (organizationId: string, start: number, end: number) => {
            reads.push({ organizationId, start, end });
            return [
              {
                createdAt: now,
                userAgentId: "agent",
                harness: "codex",
                usage: {
                  model: "default",
                  modelUsage: [
                    {
                      model: "openrouter/newer-model",
                      inputTokens: 1_000_000,
                      outputTokens: 1_000_000,
                    },
                  ],
                },
              },
            ];
          },
        },
      },
    },
    usagePrices: {
      read: async (ids: string[]) => {
        prices.push(ids);
        return new Map([["openrouter/newer-model", { input: 2, output: 8 }]]);
      },
    },
  });
  const report = await handlers.usage({ organizationId: "org", days: 7 }, makeSession(["org"]));
  expect(reads).toHaveLength(1);
  expect(reads[0]).toMatchObject({ organizationId: "org" });
  expect(reads[0]!.start).toBeLessThan(now);
  expect(reads[0]!.end).toBeGreaterThan(now);
  expect(prices).toEqual([["openrouter/newer-model"]]);
  expect(report.rows).toMatchObject([
    { model: "openrouter/newer-model", costUsd: 10, pricedTurns: 1 },
  ]);
});
