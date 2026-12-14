import { agentId, organizationId, runtimeFixture } from "../test-support.ts";
import { expect, test } from "bun:test";

test("sync removes deleted routine and subscription memory after reconnect without removing other scopes", async () => {
  const f = await runtimeFixture();
  try {
    const routineId = crypto.randomUUID();
    const subscriptionId = crypto.randomUUID();
    const survivingId = crypto.randomUUID();
    await f.store.memories.apply(
      organizationId,
      agentId,
      [
        { op: "add", scope: { kind: "profile" }, text: "Keep answers short." },
        { op: "add", scope: { kind: "notes" }, text: "Unrelated working note." },
        { op: "add", scope: { kind: "routine", id: routineId }, text: "Deleted routine." },
        {
          op: "add",
          scope: { kind: "subscription", id: subscriptionId },
          text: "Deleted subscription.",
        },
        { op: "add", scope: { kind: "routine", id: survivingId }, text: "Keep this routine." },
      ],
      { turnId: null, conversationId: null, threadId: null },
      f.now(),
    );
    const reconcile = f.control.api.reconcile.bind(f.control.api);
    let deleted = false;
    let online = true;
    f.control.api.reconcile = async (...args) => {
      if (!online) throw new TypeError("Network unavailable");
      const result = await reconcile(...args);
      const candidates = args[1].memoryScopes ?? [];
      return {
        ...result,
        removedMemoryScopes: deleted
          ? candidates.filter((scope) => scope.id === routineId || scope.id === subscriptionId)
          : [],
      };
    };
    await f.runtime.start();
    expect((await f.store.memories.list(organizationId, agentId, undefined, f.now())).length).toBe(
      5,
    );
    deleted = true;
    online = false;
    await f.runtime.sync();
    await f.settle();
    expect(await f.runtime.memoryList(agentId)).toHaveLength(5);
    online = true;
    await f.runtime.sync();
    await f.settle();
    const remaining = await f.store.memories.list(organizationId, agentId, undefined, f.now());
    expect(remaining.map((entry) => entry.text).sort()).toEqual([
      "Keep answers short.",
      "Keep this routine.",
      "Unrelated working note.",
    ]);
    expect((await f.runtime.memoryList(agentId)).map((entry) => entry.text).sort()).toEqual(
      remaining.map((entry) => entry.text).sort(),
    );
  } finally {
    await f.close();
  }
});
