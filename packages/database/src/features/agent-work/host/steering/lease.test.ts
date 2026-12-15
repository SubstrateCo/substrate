import { ConflictError } from "../../../../errors";
import { desktopDevices } from "../../../../schema";
import { hostFixture } from "../../../../testing/agent-work/host";
import { setupDatabase } from "../../../../testing/database/database";
import { rejection } from "../../../../testing/rejection";
import { progressTurn, startTurn } from "../lifecycle/lifecycle";
import { steerTurn } from "./steer";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("a paused handoff cannot block owner steering or carry passive context with it", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "First");
  const [claimed] = await x.claim();
  const id = claimed!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }));
  const session = await x.session({ kind: "dm", key: claimed!.session.key });
  const epoch = await x.item(session, { source: "epoch", fromEpoch: 0 });
  const passive = await x.item(session, {
    source: "thread_context",
    messageIds: [crypto.randomUUID()],
    targetTurnId: id,
    conversationId: x.dm.id,
    threadId: crypto.randomUUID(),
  });
  await f.db
    .update(desktopDevices)
    .set({ backgroundPaused: true })
    .where(eq(desktopDevices.id, x.identity.deviceId));
  await x.alice.sendMessage(x.dm.id, "Second", root.id);
  const result = await x.run((tx) =>
    steerTurn(
      tx,
      x.identity,
      id,
      { attempt: 1, harnessCanSteer: true, awaitingRequestIds: [] },
      new Date(Date.now() + 5000),
    ),
  );
  expect(result.items.map((item) => item.source)).toEqual(["owner_message"]);
  expect((await x.itemRow(epoch.id)).status).toBe("pending");
  expect((await x.itemRow(passive.id)).turnId).toBeNull();
});

test("at lease expiry progress cannot renew the attempt and start is rejected", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "First");
  const [claimed] = await x.claim();
  const id = claimed!.turn.id;
  const expiry = new Date(claimed!.turn.leaseExpiresAt!);
  await x.run((tx) =>
    progressTurn(tx, x.identity, id, { attempt: 1, consumedItemIds: [], activity: "Late" }, expiry),
  );
  expect((await x.turnRow(id)).leaseExpiresAt).toEqual(expiry);
  expect(
    await rejection(
      x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }, expiry)),
    ),
  ).toBeInstanceOf(ConflictError);
});

test("an expired lease cannot steer new owner input", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "First");
  const [claimed] = await x.claim();
  const id = claimed!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }));
  await x.alice.sendMessage(x.dm.id, "Second");
  const renewed = (await x.turnRow(id)).leaseExpiresAt!;
  expect(
    await rejection(
      x.run((tx) =>
        steerTurn(
          tx,
          x.identity,
          id,
          { attempt: 1, harnessCanSteer: true, awaitingRequestIds: [] },
          renewed,
        ),
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await x.items()).filter((item) => item.status === "pending")).toHaveLength(1);
});
