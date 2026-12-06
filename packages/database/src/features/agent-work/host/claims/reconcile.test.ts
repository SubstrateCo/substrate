import { hostFixture, soon } from "../../../../testing/agent-work/host";
import { setupDatabase } from "../../../../testing/database/database";
import { startTurn } from "../lifecycle/lifecycle";
import { createHostRepository } from "../repository";
import { ownerPreemptGraceMs } from "../steering/steer";
import { reconcileHost } from "./reconcile";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("reconciliation claims work and returns it again after a lost response", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Summarize the week");
  const input = { busySessionIds: [], turns: [] };
  const first = await x.run((tx) => reconcileHost(tx, x.identity, input, soon()));
  expect(first.turns).toHaveLength(1);
  expect(first.turns[0]!.items[0]!.source).toBe("owner_message");
  const second = await x.run((tx) => reconcileHost(tx, x.identity, input, soon()));
  expect(second.turns.map(({ turn }) => turn.id)).toEqual(first.turns.map(({ turn }) => turn.id));
});

test("reconciliation delivers pending input only to the reported live attempt", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Start");
  const [claimed] = await x.claim();
  const turnId = claimed!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, turnId, { attempt: 1, droppedItemIds: [] }));
  await x.alice.sendMessage(x.dm.id, "One more thing");
  const reconcile = (attempt: number) =>
    x.run((tx) =>
      reconcileHost(
        tx,
        x.identity,
        {
          busySessionIds: [],
          turns: [{ turnId, attempt, harnessCanSteer: true, awaitingRequestIds: [] }],
        },
        soon(),
      ),
    );
  const stale = await reconcile(2);
  expect(stale.inputs).toEqual([]);
  expect((await x.items()).filter((item) => item.status === "pending")).toHaveLength(1);
  const current = await reconcile(1);
  expect(current.inputs).toHaveLength(1);
  expect(current.inputs[0]).toMatchObject({ turnId, attempt: 1, waiting: false });
  expect(current.inputs[0]!.items).toHaveLength(1);
  expect(current.inputs[0]!.items[0]!.steered).toBe(true);
  expect(current.turns[0]!.items).toEqual(expect.arrayContaining(current.inputs[0]!.items));
});

test("reconciliation returns an owner-preempted turn in its stopping state", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 1 })
    .where(eq(userAgents.id, x.agent.agentId));
  const routine = await x.session({
    key: sessionKeys.routine(crypto.randomUUID()),
    kind: "routine",
  });
  await x.item(routine, {
    source: "routine",
    routineId: crypto.randomUUID(),
    revision: 1,
    scheduledAt: new Date().toISOString(),
  });
  const [claimed] = await x.claim();
  await x.run((tx) =>
    startTurn(tx, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  await x.alice.sendMessage(x.dm.id, "Please stop and answer");
  const result = await x.run((tx) =>
    reconcileHost(
      tx,
      x.identity,
      {
        busySessionIds: [],
        turns: [
          {
            turnId: claimed!.turn.id,
            attempt: 1,
            harnessCanSteer: true,
            awaitingRequestIds: [],
          },
        ],
      },
      new Date(Date.now() + ownerPreemptGraceMs + 5_000),
    ),
  );
  expect(result.turns[0]!.turn).toMatchObject({
    id: claimed!.turn.id,
    status: "stopping",
    interruption: "owner",
  });
  expect(result.inputs).toEqual([
    {
      turnId: claimed!.turn.id,
      attempt: 1,
      items: [],
      waiting: true,
    },
  ]);
});

test("reconciliation ignores foreign reported turns without exposing their work", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Private");
  const [claimed] = await x.claim();
  const result = await x.run((tx) =>
    reconcileHost(
      tx,
      { ...x.identity, userId: "bob", deviceId: crypto.randomUUID() },
      {
        busySessionIds: [],
        turns: [
          {
            turnId: claimed!.turn.id,
            attempt: 1,
            harnessCanSteer: true,
            awaitingRequestIds: [],
          },
        ],
      },
    ),
  );
  expect(result).toEqual({ turns: [], inputs: [], nextAvailableAt: null });
});

test("reconciliation says when the next delayed item becomes available", async () => {
  const x = await hostFixture(f);
  const session = await x.session({ key: sessionKeys.dm(x.dm.id), kind: "dm" });
  const later = new Date(Date.now() + 120_000);
  await x.item(
    session,
    {
      source: "owner_message",
      messageId: crypto.randomUUID(),
      conversationId: x.dm.id,
      threadId: null,
    },
    { availableAt: later },
  );
  const host = createHostRepository(f.db, x.identity);
  const idle = await host.reconcile({ busySessionIds: [], turns: [] });
  expect(idle.result).toEqual({ turns: [], inputs: [], nextAvailableAt: later.toISOString() });
  await x.alice.sendMessage(x.dm.id, "Now");
  // Work available now that the host holds back: the full reconciliation still reports the time.
  const held = await host.reconcile({ busySessionIds: [session.id], turns: [] });
  expect(held.result).toEqual({ turns: [], inputs: [], nextAvailableAt: later.toISOString() });
  // A host with live turns cycles anyway and gets no time.
  const busy = await host.reconcile({ busySessionIds: [], turns: [] });
  expect(busy.result.turns).toHaveLength(1);
  expect(busy.result.nextAvailableAt).toBeNull();
});

test("reconciliation honors locally held sessions", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Wait for compaction");
  const [item] = await x.items();
  const result = await x.run((tx) =>
    reconcileHost(tx, x.identity, { busySessionIds: [item!.sessionId], turns: [] }),
  );
  expect(result.turns).toEqual([]);
  expect((await x.items())[0]!.status).toBe("pending");
});
import { sessionKeys } from "@substrate/contracts/agent-work";

import { userAgents } from "../../../../schema";
