import { sessionKeys } from "@substrate/contracts/agent-work";

import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { finishHeldTurn, startTurn } from "../host/lifecycle/lifecycle";
import { setWake } from "../queue/wakes";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("a later owner request cannot lend its budget to a timer in the same DM", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Check back in two minutes");
  const session = await x.session({
    kind: "dm",
    key: sessionKeys.dm(root.id),
    origin: { conversationId: x.dm.id, threadId: root.id },
  });
  const start = async (now?: Date) => {
    const [claim] = await x.claim({}, now);
    const id = claim!.turn.id;
    await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }, now));
    return id;
  };
  const finish = (id: string, tokens: number, now?: Date) =>
    x.run((tx) =>
      finishHeldTurn(
        tx,
        x.identity,
        id,
        {
          attempt: 1,
          status: "completed",
          outcome: "silent",
          error: null,
          attentionReason: null,
          interruption: null,
          usage: { totalTokens: tokens },
          consumedItemIds: [],
          stillQueuedItemIds: [],
        },
        now,
      ),
    );
  const original = await start();
  const at = new Date(Date.now() + 120_000);
  await x.run((tx) =>
    setWake(tx, session, original, { requestId: crypto.randomUUID(), at, note: "Check" }),
  );
  await finish(original, 16_688_097);
  await x.alice.sendMessage(x.dm.id, "Separate request", root.id);
  const other = await start();
  await finish(other, 40);
  const timer = await start(at);
  await finish(timer, 12, at);
  expect(await x.turnRow(original)).toMatchObject({ goalStarts: 2, goalTokens: 16_688_109 });
  expect(await x.turnRow(other)).toMatchObject({ goalStarts: 1, goalTokens: 40 });
});
