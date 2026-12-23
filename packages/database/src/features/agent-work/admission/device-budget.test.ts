import { sessionKeys } from "@substrate/contracts/agent-work";

import { commit } from "../../../core/effects";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { probeHost } from "../host/claims/reconcile";
import { finishHeldTurn, startTurn } from "../host/lifecycle/lifecycle";
import { automaticBurst, refillMs, reserveAutomaticStart } from "./device-budget";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("eight agents with separate slots share six immediate starts; the rest drain once on refill", async () => {
  const x = await hostFixture(f);
  const due = [];
  for (let index = 0; index < 8; index++) {
    const agent = await x.sibling(`Scheduled ${index}`);
    const routineId = crypto.randomUUID();
    const session = await x.session(
      { kind: "routine", key: sessionKeys.routine(routineId) },
      agent,
    );
    const item = await x.item(session, {
      source: "routine",
      routineId,
      revision: 1,
      scheduledAt: new Date().toISOString(),
    });
    due.push(item.id);
  }
  const now = new Date();
  const delivered: string[] = [];
  const samples: number[] = [];
  const cycle = async (at: Date) => {
    const claims = await x.claim({}, at);
    expect(await x.claim({}, at)).toHaveLength(0);
    const started = await Promise.all(
      claims.map(({ turn }) =>
        commit(f.db, (tx) =>
          startTurn(tx, x.identity, turn.id, { attempt: 1, droppedItemIds: [] }, at),
        ),
      ),
    );
    for (const [index, start] of started.entries()) {
      const event = start.analytics?.find((event) => event.event === "agent_turn_started");
      if (!event) continue;
      expect(event.properties.automatic).toBe(true);
      samples.push(event.properties.background_concurrency ?? 0);
      const { turn, items } = claims[index]!;
      delivered.push(...items.map((item) => item.id));
      await x.run((tx) =>
        finishHeldTurn(
          tx,
          x.identity,
          turn.id,
          {
            attempt: 1,
            status: "completed",
            outcome: "silent",
            error: null,
            attentionReason: null,
            interruption: null,
            consumedItemIds: items.map((item) => item.id),
            stillQueuedItemIds: [],
            usage: null,
          },
          at,
        ),
      );
    }
    expect(started.every((start) => start.result.status === "running")).toBe(true);
    return claims.length;
  };
  expect(await cycle(now)).toBe(automaticBurst);
  expect(await cycle(new Date(+now + 9999))).toBe(0);
  expect(await cycle(new Date(+now + 10000))).toBe(1);
  expect(await cycle(new Date(+now + 20000))).toBe(1);
  expect(Math.max(...samples)).toBe(automaticBurst);
  expect(delivered.toSorted()).toEqual(due.toSorted());
});

test("a device awaiting refill retains maintenance and accepts a direct request", async () => {
  const x = await hostFixture(f);
  const session = await x.session({ kind: "memory", key: sessionKeys.memory(x.agent.agentId) });
  const review = await x.item(session, { source: "reflect", through: "1" });
  const now = new Date();
  for (let i = 0; i < automaticBurst; i++)
    await reserveAutomaticStart(f.db, x.identity.deviceId, now);
  const due = new Date(+now + refillMs);
  expect(await x.claim({}, now)).toEqual([]);
  expect((await probeHost(f.db, x.identity, now)).nextAvailableAt).toBe(due.toISOString());
  await x.alice.sendMessage(x.dm.id, "Please reply");
  expect((await x.claim({}, new Date(+now + refillMs - 1))).map((row) => row.turn.kind)).toEqual([
    "interactive",
  ]);
  expect((await x.claim({}, due)).flatMap((row) => row.items.map((item) => item.id))).toEqual([
    review.id,
  ]);
});

test("concurrent background starts share a device burst and regain one start per interval", async () => {
  const x = await hostFixture(f);
  const id = x.identity.deviceId;
  const now = new Date();
  const starts = await Promise.all(
    Array.from({ length: automaticBurst + 3 }, () => reserveAutomaticStart(f.db, id, now)),
  );
  expect(starts.filter(Boolean)).toHaveLength(automaticBurst);
  expect(await reserveAutomaticStart(f.db, id, new Date(+now + refillMs - 1))).toBe(false);
  const later = new Date(+now + refillMs);
  const refill = await Promise.all([
    reserveAutomaticStart(f.db, id, later),
    reserveAutomaticStart(f.db, id, later),
  ]);
  expect(refill.filter(Boolean)).toHaveLength(1);
});
