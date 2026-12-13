import { agentId, organizationId, runtimeFixture } from "../test-support.ts";
import { reflectionIdleMs } from "./reflection.ts";
import { expect, test } from "bun:test";

async function subscriptionReview(f: Awaited<ReturnType<typeof runtimeFixture>>) {
  for (let index = 0; index < 3; index++) {
    const subscriptionId = crypto.randomUUID();
    const session = f.control.session("subscription", subscriptionId);
    const turn = f.control.queueTurn({
      session,
      items: [
        f.control.item(
          session.id,
          {
            source: "subscription_event",
            subscriptionId,
            activityIds: [],
            messageIds: [],
            more: 0,
          },
          "Review public record context.",
        ),
      ],
    });
    await f.runtime.sync();
    await f.settle();
    await f.emit(turn.turn.id, { type: "turn.completed", result: { status: "completed" } });
  }
  await f.advance(2 * 60 * 60_000);
  await f.tick();
  return [...f.control.turns.values()].find((turn) => turn.session.kind === "memory")!;
}

test.each(["declared", "omitted"] as const)(
  "review merges preserve privacy when the private source is %s",
  async (privateSource) => {
    const f = await runtimeFixture();
    try {
      const publicTurn = crypto.randomUUID();
      const privateTurn = crypto.randomUUID();
      const publicOrigin = { turnId: publicTurn, conversationId: null, threadId: null };
      const privateOrigin = {
        turnId: privateTurn,
        conversationId: crypto.randomUUID(),
        threadId: null,
        private: true,
      };
      const publicResult = await f.store.memories.apply(
        organizationId,
        agentId,
        [{ op: "add", scope: { kind: "notes" }, text: "Public context." }],
        publicOrigin,
        f.now(),
      );
      const privateResult = await f.store.memories.apply(
        organizationId,
        agentId,
        [{ op: "add", scope: { kind: "notes" }, text: "Private context." }],
        privateOrigin,
        f.now(),
      );
      const publicId = publicResult.createdIds[0]!;
      const privateId = privateResult.createdIds[0]!;
      await f.runtime.start();
      const keeper = await subscriptionReview(f);
      const sources = [
        { kind: "memory" as const, id: publicId },
        ...(privateSource === "declared" ? [{ kind: "memory" as const, id: privateId }] : []),
      ];
      const result = await f.runtime.handleLocalTool({
        organizationId,
        agentId,
        sessionId: keeper.session.id,
        turn: { turnId: keeper.turn.id, attempt: 1 },
        tool: "update_memory",
        input: {
          operations: [
            { op: "remove", id: privateId },
            { op: "replace", id: publicId, text: "Merged context.", sources },
            {
              op: "add",
              scope: { kind: "notes" },
              text: "New merged context.",
              sources,
              private: false,
            },
          ],
        },
      });
      expect(result.success).toBe(true);
      const entries = await f.runtime.memoryList(agentId);
      expect(entries).toHaveLength(2);
      for (const entry of entries) {
        expect(entry.originPrivate).toBe(true);
        expect(entry.sources).toContainEqual({
          memoryId: null,
          ...publicOrigin,
          private: false,
        });
        if (privateSource === "declared")
          expect(entry.sources).toContainEqual({ memoryId: null, ...privateOrigin });
      }
    } finally {
      await f.close();
    }
  },
);

test.each(["missing", "unknown-memory", "unknown-turn"] as const)(
  "a %s source rejects the whole review update",
  async (source) => {
    const f = await runtimeFixture();
    try {
      await f.runtime.start();
      const first = await f.message();
      await f.completeWithReply(first.turnId);
      await f.advance(reflectionIdleMs);
      await f.tick();
      const keeper = [...f.control.turns.values()].find((turn) => turn.session.kind === "memory")!;
      const sources =
        source === "missing"
          ? undefined
          : [{ kind: source === "unknown-memory" ? "memory" : "turn", id: crypto.randomUUID() }];
      const invalid: LocalToolRequest["input"] = {
        op: "add",
        scope: { kind: "notes" },
        text: "Invalid second operation.",
      };
      if (sources) invalid.sources = sources;
      const result = await f.runtime.handleLocalTool({
        organizationId,
        agentId,
        sessionId: keeper.session.id,
        turn: { turnId: keeper.turn.id, attempt: 1 },
        tool: "update_memory",
        input: {
          operations: [
            {
              op: "add",
              scope: { kind: "notes" },
              text: "Valid first operation.",
              sources: [{ kind: "turn", id: first.turnId }],
            },
            invalid,
          ],
        },
      });
      expect(result).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
      expect(await f.runtime.memoryList(agentId)).toEqual([]);
    } finally {
      await f.close();
    }
  },
);
import type { LocalToolRequest } from "@substrate/contracts/agent-tools/mcp";

test.each(["replace", "remove"] as const)(
  "review rejects a stale %s after the owner corrects memory",
  async (op) => {
    const f = await runtimeFixture();
    try {
      await f.runtime.start();
      const { createdIds } = await f.store.memories.apply(
        organizationId,
        agentId,
        [{ op: "add", scope: { kind: "profile" }, text: "Original rule." }],
        { turnId: null, conversationId: null, threadId: null },
        f.now(),
      );
      const id = createdIds[0]!;
      const first = await f.message();
      await f.completeWithReply(first.turnId);
      await f.advance(reflectionIdleMs);
      await f.tick();
      const keeper = [...f.control.turns.values()].find((turn) => turn.session.kind === "memory")!;
      await f.runtime.memoryUpdate(id, "Owner correction.");
      const result = await f.runtime.handleLocalTool({
        organizationId,
        agentId,
        sessionId: keeper.session.id,
        turn: { turnId: keeper.turn.id, attempt: 1 },
        tool: "update_memory",
        input: {
          operations: [
            {
              op: "add",
              scope: { kind: "notes" },
              text: "Must not be saved.",
              sources: [{ kind: "turn", id: first.turnId }],
            },
            ...(op === "replace"
              ? [
                  {
                    op,
                    id,
                    text: "Stale rule.",
                    sources: [{ kind: "memory", id }],
                  },
                ]
              : [{ op, id }]),
          ],
        },
      });
      expect(result).toMatchObject({
        success: false,
        error: {
          code: "INVALID_INPUT",
          message: expect.stringContaining("changed since this review"),
        },
      });
      const entries = await f.runtime.memoryList(agentId);
      expect(entries).toMatchObject([{ id, text: "Owner correction." }]);
      expect(entries).toHaveLength(1);
      const empty = await f.runtime.handleLocalTool({
        organizationId,
        agentId,
        sessionId: keeper.session.id,
        turn: { turnId: keeper.turn.id, attempt: 1 },
        tool: "update_memory",
        input: { operations: [] },
      });
      expect(empty).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
      await f.emit(keeper.turn.id, { type: "turn.completed", result: { status: "completed" } });
      expect(await f.store.memoryReflections.get(organizationId, agentId)).toBeUndefined();
    } finally {
      await f.close();
    }
  },
);

test("review replacement renews expiry through the local tool", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const { createdIds } = await f.store.memories.apply(
      organizationId,
      agentId,
      [{ op: "add", scope: { kind: "notes" }, text: "Owner asked about Acme." }],
      { turnId: null, conversationId: null, threadId: null },
      f.now(),
    );
    const id = createdIds[0]!;
    const first = await f.message();
    await f.completeWithReply(first.turnId);
    await f.advance(reflectionIdleMs);
    await f.tick();
    const keeper = [...f.control.turns.values()].find((turn) => turn.session.kind === "memory")!;
    const expiresAt = new Date(f.now() + 14 * 24 * 60 * 60_000).toISOString();
    const result = await f.runtime.handleLocalTool({
      organizationId,
      agentId,
      sessionId: keeper.session.id,
      turn: { turnId: keeper.turn.id, attempt: 1 },
      tool: "update_memory",
      input: {
        operations: [
          {
            op: "replace",
            id,
            text: "Owner asked about Acme again.",
            expiresAt,
            sources: [{ kind: "turn", id: first.turnId }],
          },
        ],
      },
    });
    expect(result).toMatchObject({ success: true, data: { applied: 1 } });
    expect(await f.runtime.memoryList(agentId)).toMatchObject([
      { id, text: "Owner asked about Acme again.", expiresAt },
    ]);
  } finally {
    await f.close();
  }
});
