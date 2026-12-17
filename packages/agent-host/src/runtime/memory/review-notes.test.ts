import { agentId, organizationId, runtimeFixture } from "../test-support.ts";
import { expect, test } from "bun:test";

test("a weekly review reads and maintains only the subscriptions in its delivered scope", async () => {
  const f = await runtimeFixture();
  try {
    const id = crypto.randomUUID();
    const other = crypto.randomUUID();
    for (const subscription of [id, other])
      await f.store.memories.apply(
        organizationId,
        agentId,
        [{ op: "add", scope: { kind: "subscription", id: subscription }, text: subscription }],
        { turnId: null, conversationId: null, threadId: null, private: true },
        f.now(),
      );
    await f.runtime.start();
    const session = f.control.session("dm", crypto.randomUUID());
    const turn = f.control.queueTurn({
      session,
      items: [
        f.control.item(session.id, {
          source: "subscription_review",
          reason: "weekly",
          period: "2026-W23",
          subscriptions: [id],
        }),
      ],
    });
    await f.runtime.sync();
    await f.settle();
    const text = f.turnCommand(turn.turn.id).input.text;
    expect(text).toContain(id);
    expect(text).not.toContain(other);
    const request = {
      organizationId,
      agentId,
      sessionId: session.id,
      turn: { turnId: turn.turn.id, attempt: 1 },
    };
    const call = (scope: { kind: string; id?: string }) =>
      f.runtime.handleLocalTool({
        ...request,
        tool: "remember",
        input: { scope, text: "Awaiting the owner's decision." },
      });
    expect(await call({ kind: "subscription", id })).toMatchObject({ success: true });
    for (const scope of [
      { kind: "subscription", id: other },
      { kind: "routine", id },
      { kind: "notes" },
      { kind: "profile" },
    ])
      expect(await call(scope)).toMatchObject({ success: false });
    expect(
      await f.runtime.handleLocalTool({ ...request, tool: "search_memory", input: { id: other } }),
    ).toMatchObject({ success: true, data: { entries: [] } });
    const entries = await f.runtime.memoryList(agentId);
    const own = entries.find((entry) => entry.text === id)!;
    const unrelated = entries.find((entry) => entry.text === other)!;
    expect(
      await f.runtime.handleLocalTool({
        ...request,
        tool: "forget",
        input: { id: unrelated.id },
      }),
    ).toMatchObject({ success: false });
    expect(
      await f.runtime.handleLocalTool({ ...request, tool: "forget", input: { id: own.id } }),
    ).toMatchObject({ success: true });
  } finally {
    await f.close();
  }
});
