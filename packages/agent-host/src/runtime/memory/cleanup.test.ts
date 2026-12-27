import { agentId, organizationId, runtimeFixture } from "../test-support.ts";
import { expect, test } from "bun:test";

test("cleanup retries failed batches and does not skip scopes when the list shrinks", async () => {
  const f = await runtimeFixture();
  try {
    const refs = Array.from({ length: 1002 }, () => ({
      userAgentId: agentId,
      kind: "routine" as const,
      id: crypto.randomUUID(),
    }));
    f.store.memories.scopedRefs = async () => refs;
    const reconcile = f.control.api.reconcile.bind(f.control.api);
    const batches: string[][] = [];
    f.control.api.reconcile = async (...args) => {
      batches.push((args[1].memoryScopes ?? []).map((s) => s.id));
      if (batches.length === 1) throw new TypeError("offline");
      return { ...(await reconcile(...args)), removedMemoryScopes: [refs[0]!] };
    };
    const list = f.store.memories.list;
    f.store.memories.list = async () => {
      throw new Error("cleanup failed");
    };
    await f.runtime.start();
    await f.hint();
    f.store.memories.list = list;
    await f.hint();
    const tail = refs.slice(1000).map((s) => s.id);
    refs.shift();
    await f.hint();
    expect(batches[0]).toHaveLength(1000);
    expect(batches[1]).toEqual(batches[0]!);
    expect(batches[2]).toEqual(batches[0]!);
    expect(batches[3]).toEqual(tail);
  } finally {
    await f.close();
  }
});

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

test("frequent hint cycles throttle memory cleanup scans and redundant quota renewals", async () => {
  const f = await runtimeFixture();
  try {
    const routineId = crypto.randomUUID();
    await f.store.memories.apply(
      organizationId,
      agentId,
      [{ op: "add", scope: { kind: "routine", id: routineId }, text: "Keep this routine." }],
      { turnId: null, conversationId: null, threadId: null },
      f.now(),
    );
    await f.runtime.start();
    const sent = await f.message();
    await f.completeWithReply(sent.turnId);
    const connectionId = crypto.randomUUID();
    const snapshot = {
      pools: [{ poolId: "plan", meters: [{ meterId: "weekly", usedPercent: 40 }] }],
    };
    await f.nativeOutput(sent.sessionId, { type: "quota.updated", connectionId, snapshot });

    const hasMemoryScopes = (call: { body: unknown }) =>
      JSON.stringify(call.body).includes('"memoryScopes"');
    const scopesBefore = f.hostCalls("reconcile").filter(hasMemoryScopes).length;
    const quotasBefore = f.hostCalls("quota").length;
    expect(scopesBefore).toBeGreaterThan(0);
    expect(quotasBefore).toBeGreaterThan(0);

    await f.hint();
    await f.hint();
    await f.hint();

    const scopesAfter = f.hostCalls("reconcile").filter(hasMemoryScopes).length;
    const quotasAfter = f.hostCalls("quota").length;

    expect(scopesAfter).toBe(scopesBefore);
    expect(quotasAfter).toBe(quotasBefore);

    await f.advance(5 * 60_000);
    await f.hint();
    expect(f.hostCalls("quota")).toHaveLength(quotasBefore + 1);
    expect(f.hostCalls("reconcile").filter(hasMemoryScopes)).toHaveLength(scopesBefore);

    await f.advance(5 * 60_000);
    await f.hint();
    expect(f.hostCalls("reconcile").filter(hasMemoryScopes)).toHaveLength(scopesBefore + 1);
  } finally {
    await f.close();
  }
});
