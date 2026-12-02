import { setupDatabase } from "../../../testing/database";
import { hostFixture, soon } from "../../../testing/host";
import { startTurn } from "./lifecycle";
import { reconcileHost } from "./reconcile";
import { expect, test } from "bun:test";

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
  expect(result).toEqual({ turns: [], inputs: [] });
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
