import { sessionKeys } from "@substrate/contracts/agent-work";

import { hostFixture } from "../../../../testing/agent-work/host";
import { setupDatabase } from "../../../../testing/database/database";
import { agentTurns } from "../../turns/turns.schema";
import { finishHeldTurn, startTurn } from "../lifecycle/lifecycle";
import { receiveInput } from "./receipts";
import { steerTurn } from "./steer";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("delivery receipts cannot requeue an item from an older attempt", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Start");
  const [claimed] = await x.claim();
  const turnId = claimed!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, turnId, { attempt: 1, droppedItemIds: [] }));
  const session = await x.session({ key: sessionKeys.dm(root.id), kind: "dm" });
  const item = await x.item(session, {
    source: "owner_message",
    messageId: crypto.randomUUID(),
    conversationId: x.dm.id,
    threadId: null,
  });
  await x.run((tx) =>
    steerTurn(tx, x.identity, turnId, {
      attempt: 1,
      harnessCanSteer: true,
      awaitingRequestIds: [],
    }),
  );
  await f.db.update(agentTurns).set({ attempt: 2 }).where(eq(agentTurns.id, turnId));
  await x.run((tx) =>
    receiveInput(tx, x.identity, {
      turnId,
      attempt: 1,
      receipt: { kind: "item", id: item.id, result: "undelivered" },
    }),
  );
  expect(await x.itemRow(item.id)).toMatchObject({ status: "submitted", turnId });
});

test("a repeated inline approval receipt consumes only its own decision", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Start");
  const [claimed] = await x.claim();
  const session = await x.session({ key: sessionKeys.dm(root.id), kind: "dm" });
  const requestId = crypto.randomUUID();
  const item = await x.item(session, {
    source: "approval_result",
    requestId,
    anchorMessageId: null,
  });
  const receipt = {
    turnId: claimed!.turn.id,
    attempt: 1,
    receipt: { kind: "approval" as const, id: requestId },
  };
  await x.run((tx) => receiveInput(tx, x.identity, receipt));
  await x.run((tx) => receiveInput(tx, x.identity, receipt));
  expect(await x.itemRow(item.id)).toMatchObject({ status: "consumed", turnId: claimed!.turn.id });
});

test("an inline approval receipt received after the turn ends prevents its decision from starting another turn", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Start");
  const [claimed] = await x.claim();
  const turnId = claimed!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, turnId, { attempt: 1, droppedItemIds: [] }));
  const session = await x.session({ key: sessionKeys.dm(root.id), kind: "dm" });
  const requestId = crypto.randomUUID();
  const item = await x.item(session, {
    source: "approval_result",
    requestId,
    anchorMessageId: null,
  });
  await x.run((tx) =>
    finishHeldTurn(tx, x.identity, turnId, {
      attempt: 1,
      status: "completed",
      outcome: null,
      error: null,
      attentionReason: null,
      interruption: null,
      consumedItemIds: [],
      stillQueuedItemIds: [],
      usage: null,
    }),
  );
  expect((await x.itemRow(item.id)).status).toBe("pending");
  await x.run((tx) =>
    receiveInput(tx, x.identity, {
      turnId,
      attempt: 1,
      receipt: { kind: "approval", id: requestId },
    }),
  );
  expect(await x.itemRow(item.id)).toMatchObject({ status: "consumed", turnId });
  expect(await x.claim()).toEqual([]);
});
