import { ConflictError } from "../../../../errors";
import { measureDatabaseWork } from "../../../../measurement";
import { agentTurns, agentWorkItems } from "../../../../schema";
import { hostWork } from "../../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../../testing/agent-work/host";
import { setupDatabase } from "../../../../testing/database/database";
import { rejection } from "../../../../testing/rejection";
import { stopTurn } from "../../owner/commands";
import { runWorkflow } from "../../workflow";
import { requireHeldTurnWithSession } from "../held-turn";
import { maxAutoRecoveries, recoverTurnEffect } from "./recovery";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function claimed(start = true, name = "Research") {
  const x = await hostFixture(f, name);
  await x.alice.sendMessage(x.dm.id, "Work");
  const [turn] = await x.claim();
  const host = await hostWork(f.db, x.agent.identity);
  if (start) await host.start(turn!.turn.id, { attempt: 1, droppedItemIds: [] });
  const recover = (attempt: number, unfinishedTool = false, unfinishedToolReplayable = false) =>
    host
      .recover(turn!.turn.id, { attempt, unfinishedTool, unfinishedToolReplayable })
      .then((result) => result.result);
  return { ...x, host, turn: turn!, recover };
}

test("a turn that never started puts its batch back", async () => {
  const x = await claimed(false);
  const recovery = await measureDatabaseWork(() => x.recover(1));
  expect(recovery.result).toEqual({ action: "requeued" });
  expect(recovery.statements).toBeLessThanOrEqual(7);
  expect((await x.turnRow(x.turn.turn.id)).status).toBe("cancelled");
  expect((await x.items()).map((item) => item.status)).toEqual(["pending"]);
});

test("a started turn continues as its next attempt a few times, then needs the owner", async () => {
  const x = await claimed();
  expect(await x.recover(1)).toEqual({ action: "continue" });
  expect(await x.turnRow(x.turn.turn.id)).toMatchObject({
    status: "assigned",
    attempt: 2,
    generation: 2,
    recoveries: 1,
    interruption: "app",
  });
  expect(await x.recover(1).catch((error: Error) => error.name)).toBe("ConflictError");
  for (let attempt = 2; attempt <= maxAutoRecoveries; attempt++) {
    await x.host.start(x.turn.turn.id, { attempt, droppedItemIds: [] });
    expect(await x.recover(attempt)).toEqual({ action: "continue" });
  }
  const last = maxAutoRecoveries + 1;
  await x.host.start(x.turn.turn.id, { attempt: last, droppedItemIds: [] });
  expect(await x.recover(last)).toEqual({ action: "needs_attention", reason: "interrupted_again" });
  expect((await x.turnRow(x.turn.turn.id)).finishedAt).not.toBeNull();
  expect((await x.items()).map((item) => item.status)).toEqual(["submitted"]);
});

test("recovery charges the interrupted attempt once and starts a fresh usage sample", async () => {
  const x = await claimed();
  const id = x.turn.turn.id;
  await f.db
    .update(agentTurns)
    .set({ usage: { totalTokens: 321 } })
    .where(eq(agentTurns.id, id));
  await x.recover(1);
  await x.host.start(id, { attempt: 2, droppedItemIds: [] });
  expect(await x.turnRow(id)).toMatchObject({ goalTokens: 321, goalStarts: 2, usage: null });
  await x.recover(2);
  expect((await x.turnRow(id)).goalTokens).toBe(321);
});

test("a delayed requeue cannot cancel a replacement assigned attempt", async () => {
  const x = await claimed(false);
  const id = x.turn.turn.id;
  const { turn, session } = await requireHeldTurnWithSession(f.db, x.identity, id, 1);
  await x.host.start(id, { attempt: 1, droppedItemIds: [] });
  await x.recover(1);
  const late = x.run((tx) =>
    runWorkflow(
      recoverTurnEffect(
        tx,
        turn,
        session,
        { unfinishedTool: false },
        x.identity.deviceId,
        new Date(),
      ),
    ),
  );
  expect(await rejection(late)).toBeInstanceOf(ConflictError);
  await x.host.start(id, { attempt: 2, droppedItemIds: [] });
  expect(await x.turnRow(id)).toMatchObject({ status: "running", attempt: 2 });
});

test("late recovery evidence from an old attempt cannot interrupt its replacement", async () => {
  const x = await claimed();
  const id = x.turn.turn.id;
  const { turn, session } = await requireHeldTurnWithSession(f.db, x.identity, id, 1);
  await x.recover(1);
  await x.host.start(id, { attempt: 2, droppedItemIds: [] });
  // Another request had already read attempt one before the first recovery committed.
  const late = x.run((tx) =>
    runWorkflow(
      recoverTurnEffect(
        tx,
        turn,
        session,
        { unfinishedTool: true },
        x.identity.deviceId,
        new Date(),
      ),
    ),
  );
  expect(await rejection(late)).toBeInstanceOf(ConflictError);
  expect(await x.turnRow(id)).toMatchObject({
    status: "running",
    attempt: 2,
    attentionReason: null,
  });
});

test("a turn continues when its only unfinished calls are Substrate tool calls", async () => {
  const replayable = await claimed();
  expect(await replayable.recover(1, true, true)).toEqual({ action: "continue" });
});

test("stopping a retry before start cannot charge the previous attempt a second time", async () => {
  const x = await claimed();
  const id = x.turn.turn.id;
  await x.host.progress(id, { attempt: 1, consumedItemIds: [], usage: { totalTokens: 7 } });
  await x.recover(1);
  const charged = await x.turnRow(id);
  expect(charged.goalTokens).toBe(7);
  await x.run((tx) => stopTurn(tx, x.owner, id));
  expect(await x.recover(2)).toEqual({ action: "cancelled" });
  expect(await x.turnRow(id)).toMatchObject({
    goalStarts: 1,
    goalTokens: 7,
    goalElapsedMs: charged.goalElapsedMs,
  });
});

test("an unfinished tool call or unconfirmed steered input needs the owner", async () => {
  const x = await claimed();
  expect(await x.recover(1, true)).toEqual({
    action: "needs_attention",
    reason: "unfinished_tool",
  });

  const y = await claimed(true, "Second");
  const session = await y.session({ key: y.turn.session.key, kind: "dm" });
  const steered = await y.item(session, {
    source: "owner_message",
    messageId: crypto.randomUUID(),
    conversationId: y.dm.id,
    threadId: null,
  });
  await f.db
    .update(agentWorkItems)
    .set({ status: "submitted", steered: true, turnId: y.turn.turn.id })
    .where(eq(agentWorkItems.id, steered.id));
  expect(await y.recover(1)).toEqual({ action: "needs_attention", reason: "uncertain_input" });
  expect(await y.itemRow(steered.id)).toMatchObject({ status: "uncertain", reason: "interrupted" });
});

test("a stopped turn is cancelled, and a turn the owner interrupted resumes in the next turn", async () => {
  const x = await claimed();
  await f.db
    .update(agentTurns)
    .set({ status: "stopping", interruption: "stop" })
    .where(eq(agentTurns.id, x.turn.turn.id));
  expect(await x.recover(1)).toEqual({ action: "cancelled" });

  const y = await claimed(true, "Second");
  await f.db
    .update(agentTurns)
    .set({ status: "stopping", interruption: "owner" })
    .where(eq(agentTurns.id, y.turn.turn.id));
  expect(await y.recover(1)).toEqual({ action: "interrupted" });
  const [recovery] = await f.db
    .select()
    .from(agentWorkItems)
    .where(eq(agentWorkItems.source, "recovery"));
  expect(recovery?.sourceRef).toEqual({ source: "recovery", turnId: y.turn.turn.id });
});

test("a handoff turn ends without a resume note", async () => {
  const x = await claimed();
  await f.db.update(agentTurns).set({ handoff: true }).where(eq(agentTurns.id, x.turn.turn.id));
  expect(await x.recover(1)).toEqual({ action: "interrupted" });
  expect(
    await f.db.select().from(agentWorkItems).where(eq(agentWorkItems.source, "recovery")),
  ).toEqual([]);
});
