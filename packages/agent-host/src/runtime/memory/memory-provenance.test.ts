import { reflectionIdleMs } from "./reflection.ts";
import { agentId, organizationId, runtimeFixture } from "../test-support.ts";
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
  await f.advance(reflectionIdleMs);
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
      await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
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
